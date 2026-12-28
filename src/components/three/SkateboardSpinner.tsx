'use client'

import * as THREE from 'three'
import { Canvas, useFrame } from '@react-three/fiber'
import { Environment, OrbitControls, useGLTF, useTexture } from '@react-three/drei'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'

  // 1x1 transparent (pour overlays “vides”)
const EMPTY_PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAukB9oV6oN8AAAAASUVORK5CYII='
// 1x1 blanc (pour un mask par défaut = pas de masquage)
const WHITE_PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/xcAAn8B9Q6sJwAAAABJRU5ErkJggg=='

// Utilitaire : passe la texture en sRGB quel que soit ta version de three (types-safe).
// Remplace ENTIEREMENT ta fonction par celle-ci
function setTextureSRGB(tex: THREE.Texture) {
  // three r150+ : colorSpace
  if ('colorSpace' in tex) {
    (tex as any).colorSpace = (THREE as any).SRGBColorSpace ?? 3001
    return
  }
  // three r14x : encoding (⚠ ne pas référencer THREE.sRGBEncoding)
  if ('encoding' in tex) {
    ;(tex as any).encoding = 3001 as any  // 3001 = sRGBEncoding
  }
}

/** ---------- helpers overlay (colle l'image par-dessus le matériau PBR existant) ---------- */
function applyDeckOverlay(
  material: THREE.MeshStandardMaterial,
  overlay: THREE.Texture,
  initialMix = 1,
  mask?: THREE.Texture // ← nouveau paramètre optionnel
) {
  overlay.flipY = false
  setTextureSRGB(overlay)
  if (mask) { mask.flipY = false; setTextureSRGB(mask) }

  const mat = material.clone()
  ;(mat as any).userData.overlayMap = overlay
  ;(mat as any).userData.overlayMix = initialMix
  ;(mat as any).userData.maskMap = mask ?? null

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.overlayMap = { value: (mat as any).userData.overlayMap }
    shader.uniforms.overlayMix = { value: (mat as any).userData.overlayMix }
    shader.uniforms.maskMap    = { value: (mat as any).userData.maskMap }
    shader.uniforms.hasMask    = { value: !!(mat as any).userData.maskMap }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `
      #include <common>
      uniform sampler2D overlayMap;
      uniform sampler2D maskMap;
      uniform float overlayMix;
      uniform bool hasMask;
      `
    )

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      #include <map_fragment>
      #if defined(USE_MAP)
        vec2 deckUv = vMapUv;
      #elif defined(USE_UV)
        vec2 deckUv = vUv;
      #else
        vec2 deckUv = vec2(0.0); // pas d'UV → on n'applique rien
      #endif

      #if defined(USE_MAP) || defined(USE_UV)
        vec4 overlayColor = texture2D( overlayMap, deckUv );
        float maskK = hasMask ? texture2D( maskMap, deckUv ).r : 1.0;
        float k = overlayMix * maskK;
        diffuseColor.rgb = mix( diffuseColor.rgb, overlayColor.rgb, k );
      #endif
      `
    )

    ;(mat as any).userData.shader = shader
  }

  ;(mat as any).setOverlay = (tex: THREE.Texture) => {
    tex.flipY = false
    setTextureSRGB(tex)
    ;(mat as any).userData.overlayMap = tex
    const sh = (mat as any).userData.shader
    if (sh) sh.uniforms.overlayMap.value = tex
    mat.needsUpdate = true
  }

  ;(mat as any).setMask = (tex: THREE.Texture | null) => {
    if (tex) { tex.flipY = false; setTextureSRGB(tex) }
    ;(mat as any).userData.maskMap = tex
    const sh = (mat as any).userData.shader
    if (sh) {
      sh.uniforms.maskMap.value = tex
      sh.uniforms.hasMask.value = !!tex
    }
    mat.needsUpdate = true
  }

  ;(mat as any).setMix = (v: number) => {
    ;(mat as any).userData.overlayMix = v
    const sh = (mat as any).userData.shader
    if (sh) sh.uniforms.overlayMix.value = v
  }

  return mat
}

/** ---------- modèle nu + centrage/scale + rotation ---------- */
function FitAndSpin({ modelUrl = '/models/skateboard.glb', spin = 0.9 }: { modelUrl?: string; spin?: number }) {
  const group = useRef<THREE.Group>(null!)
  const { scene } = useGLTF(modelUrl)

  useEffect(() => {
    if (!group.current) return
    const box = new THREE.Box3().setFromObject(scene)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    scene.position.sub(center)
    const maxDim = Math.max(size.x, size.y, size.z) || 1
    const target = 2.0
    scene.scale.setScalar(target / maxDim)
  }, [scene])

  useFrame((_, dt) => {
    if (!group.current) return
    group.current.rotation.y += spin * dt
  })

  return (
    <group ref={group}>
      <primitive object={scene} />
    </group>
  )
}

/** ---------- version avec overlay (1 image stable ou crossfade multi) ---------- */
type SpinnerProps = {
  modelUrl?: string
  /** passe 1 ou plusieurs chemins d’images; si vide → pas d’overlay */
  overlayImages?: string[]
  /** active le crossfade quand il y a >= 2 images */
  enableCrossfade?: boolean
  baseSpeed?: number
  accel?: number
  /** regex pour cibler le(s) matériau(x) du dessous. Mets un nom exact si tu l’as. */
  targetRegex?: RegExp
}


function FitSpinWithOverlay({
  modelUrl = '/models/skateboard.glb',
  overlayImages = [],
  enableCrossfade = false,
  baseSpeed = 0.7,
  accel = 1.1,
  // cible par nom (mesh OU material) ; on raffinera après si besoin
  targetRegex = /deck|bottom|under|base|bahman|texture/i,
}: SpinnerProps) {
  const group = useRef<THREE.Group>(null!)
  const { scene } = useGLTF(modelUrl)

  // --- MASK (chargement sûr + fallback)
const [maskTex, setMaskTex] = useState<THREE.Texture | null>(null)
const [hasTriedMask, setHasTriedMask] = useState(false)
const maskUrl = '/decks/bottom-mask.png' // public/decks/bottom-mask.png

useEffect(() => {
  let alive = true
  const loader = new THREE.TextureLoader()
  loader.load(
    maskUrl,
    (tex) => {
      if (!alive) return
      tex.flipY = false
      setTextureSRGB(tex)
      setMaskTex(tex)
      setHasTriedMask(true)
    },
    undefined,
    () => {
      // Fichier manquant → on tourne sans masque (pas d’erreur)
      if (!alive) return
      console.warn('[Skateboard] bottom-mask.png introuvable → overlay sans masque.')
      setMaskTex(null)
      setHasTriedMask(true)
    }
  )
  return () => { alive = false }
}, [maskUrl])



  // rotation + modulation vitesse (lente sous, rapide dos)
  useFrame((_, dt) => {
    if (!group.current) return
    const angle = group.current.rotation.y
    const speed = baseSpeed + accel * (1.0 - Math.cos(angle)) * 0.5
    group.current.rotation.y += speed * dt
  })

  // centre & scale
  useEffect(() => {
    if (!group.current) return
    const box = new THREE.Box3().setFromObject(scene)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    scene.position.sub(center)
    const maxDim = Math.max(size.x, size.y, size.z) || 1
    scene.scale.setScalar(2.0 / maxDim)
  }, [scene])

  // charge les textures si fournies (sinon tableau vide)
  //const overlays = (overlayImages.length ? (useTexture(overlayImages) as THREE.Texture[]) : [])
  const wantedUrls = overlayImages.length ? overlayImages : [EMPTY_PX]
  const overlays = useTexture(wantedUrls) as THREE.Texture[]
  const hasRealOverlays = overlayImages.length > 0
  useEffect(() => {
    overlays.forEach((t) => {
      t.flipY = false
      setTextureSRGB(t)
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
      t.anisotropy = 8
    })
    if (maskTex) {
      maskTex.flipY = false
      setTextureSRGB(maskTex)
    }
  }, [overlays, maskTex])

  // repère les matériaux “dessous”
  // repère les *meshes* “dessous” (nom de mesh OU nom de matériau)
const targetMeshes = useMemo<Set<THREE.Mesh>>(() => {
  const set = new Set<THREE.Mesh>()
  const matches = (name?: string) => !!name && targetRegex.test(name)
  scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const mesh = o as THREE.Mesh
      const mat = mesh.material
      const matName = Array.isArray(mat) ? mat.map(m => (m as any)?.name).join('|') : (mat as any)?.name
      if (matches(mesh.name) || matches(matName)) {
        set.add(mesh)
      }
    }
  })
  return set
}, [scene, targetRegex])

  // applique overlay (1 image stable si overlays[0] existe)
  const patched: React.MutableRefObject<THREE.MeshStandardMaterial[] | null> = useRef(null)
  
  useEffect(() => {
    // 1) scène et cibles prêtes
    if (!targetMeshes.size || !scene) return
    // 2) il faut une vraie image d’overlay
    if (!hasRealOverlays) return
    // 3) attendre qu’on ait "tranché" pour le masque (chargé ou fallback)
    if (!hasTriedMask) return
    // 4) ne patcher qu’une seule fois (sinon recompile → flash)
    if (patched.current) return

    patched.current = []

    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh
        const geom = mesh.geometry as THREE.BufferGeometry
        const hasUV = !!geom.getAttribute('uv')
        if (!hasUV) return
        const mat = mesh.material
        if (!targetMeshes.has(mesh)) return

        const patchOne = (mm: THREE.Material, idx?: number) => {
          if (!((mm as any).isMeshStandardMaterial)) return
          const std = mm as THREE.MeshStandardMaterial
          const ov = overlays[0]
          const p = applyDeckOverlay(std, ov, 1, undefined)
          if (Array.isArray(mesh.material) && typeof idx === 'number') {
            const arr = mesh.material.slice()
            arr[idx] = p
            mesh.material = arr
          } else {
            mesh.material = p
          }
          p.needsUpdate = true
          patched.current!.push(p)
        }

        Array.isArray(mat) ? mat.forEach((mm, i) => patchOne(mm, i)) : patchOne(mat as THREE.Material)
      }
    })
    // pas de cleanup → on garde le patch tant que le composant vit
  }, [
    scene,
    targetMeshes,
    overlays,
    hasRealOverlays,
    hasTriedMask,          // ← on AJOUTE ce garde-fou
    // ⚠ on NE MET PAS maskTex ici, pour ne pas relancer le patch après chargement
  ])

  useEffect(() => {
    console.log('[targets meshes]', [...targetMeshes].map(m => m.name))
  }, [targetMeshes])

  // si crossfade activé et >=2 images : anime l’overlayMix + change d’image au dos
  const [currentIdx, setCurrentIdx] = useState(0)
  const [nextIdx, setNextIdx] = useState(overlayImages.length > 1 ? 1 : 0)
  const mixing = useRef(false)
  const mix = useRef(0)
  const triggered = useRef(false)

  useFrame((_, dt) => {
    if (!enableCrossfade) return
    if (!patched.current || overlays.length < 2) return

    const angle = group.current?.rotation.y ?? 0
    const TWO_PI = Math.PI * 2
    const norm = ((angle % TWO_PI) + TWO_PI) % TWO_PI
    const nearBack = Math.abs(norm - Math.PI) < 0.2

    if (nearBack && !triggered.current) {
      // change l'image et démarre le fondu
      patched.current.forEach((pm: any) => {
        pm.setOverlay?.(overlays[nextIdx])
        pm.setMix?.(0)
      })
      mixing.current = true
      mix.current = 0
      triggered.current = true
    } else if (!nearBack) {
      triggered.current = false
    }

    if (mixing.current) {
      mix.current = Math.min(1, mix.current + dt * 2) // ~0.5s
      patched.current.forEach((pm: any) => pm.setMix?.(mix.current))
      if (mix.current >= 1) {
        mixing.current = false
        setCurrentIdx((ci) => {
          const ni = (ci + 1) % overlays.length
          setNextIdx((ni + 1) % overlays.length)
          return ni
        })
      }
    }
  })

  return (
    <group ref={group}>
      <primitive object={scene} />
    </group>
  )
}

/** ---------- composant exporté ---------- */
export default function SkateboardSpinner() {
  // ÉTAPE 1 (stable) : 1 seule image — mets le chemin qui existe chez toi, ou laisse [] pour aucun overlay
  const overlayStep1: string[] = [
    '/decks/deck1_wide_right.png'   // ← dé-commente et vérifie que le fichier existe bien
  ]

  // ÉTAPE 2 (optionnel) : plusieurs images + crossfade
  const overlayStep2: string[] = [
     '/decks/deck1.png',
     '/decks/deck2.png',
     '/decks/deck3.png',
     '/decks/deck4.png',
  ]
  const ENABLE_CROSSFADE = false // ← passe à true quand l’étape 1 est OK

  const modelUrl = '/models/skateboard.glb'

  return (
    <div className="relative w-full h-[220px] md:h-[600px] lg:h-[680px]">
      <Canvas camera={{ position: [0, 0.8, 4], fov: 40 }} dpr={[1, 2]} gl={{ antialias: true }}>
        <ambientLight intensity={0.7} />
        <directionalLight position={[4, 6, 5]} intensity={2.0} castShadow />
        <Environment preset="city" />
        <Suspense fallback={null}>
          {overlayStep1.length === 0 && overlayStep2.length === 0 ? (
            // Modèle nu (aucune image)
            <FitAndSpin modelUrl={modelUrl} />
          ) : ENABLE_CROSSFADE ? (
            <FitSpinWithOverlay
              modelUrl={modelUrl}
              overlayImages={overlayStep2}
              enableCrossfade
              baseSpeed={0.7}
              accel={1.1}
            />
          ) : (
            <FitSpinWithOverlay
              modelUrl={modelUrl}
              overlayImages={overlayStep1}
              enableCrossfade={false}
              baseSpeed={0.7}
              accel={1.1}
            />
          )}
        </Suspense>
        <OrbitControls enablePan={false} />
      </Canvas>
    </div>
  )
}
