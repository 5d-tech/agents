import { Canvas, useThree } from "@react-three/fiber";
import { Component, type ReactNode, useEffect, useRef, useState } from "react";
import {
  ACESFilmicToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Vector3,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import BlackJackLogo from "../../components/BlackJackLogo";
import BlackJackTable, { type BlackJackTableProps } from "./BlackJackTable";
import styles from "./BlackJackTable.module.css";

type View = "front" | "top";
export type BlackJackTableSceneProps = {
  className?: string;
  onBack?: () => void;
  tableProps?: BlackJackTableProps;
};

/** Frames the table for `view`. Remounted (by key) when the view is reset. */
function CameraRig({ view }: { view: View }) {
  const { camera, gl, invalidate, size } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  useEffect(() => {
    const orbit = new OrbitControls(camera, gl.domElement);
    orbit.enablePan = false;
    orbit.enableDamping = false;
    orbit.minPolarAngle = 0.12;
    orbit.maxPolarAngle = Math.PI / 2 - 0.12;
    orbit.minAzimuthAngle = -Math.PI * 0.47;
    orbit.maxAzimuthAngle = Math.PI * 0.47;
    const onChange = () => invalidate();
    orbit.addEventListener("change", onChange);
    controls.current = orbit;
    return () => {
      orbit.removeEventListener("change", onChange);
      orbit.dispose();
      controls.current = null;
    };
  }, [camera, gl, invalidate]);

  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const target = new Vector3(0, 1.2, -0.1);
    const direction =
      view === "top" ? new Vector3(0, 12, 4.5) : new Vector3(1.9, 6.3, 10);
    const halfFov = (camera.fov * Math.PI) / 360;
    const distance = Math.max(
      4.25 / ((Math.tan(halfFov) * size.width) / size.height),
      2.65 / Math.tan(halfFov),
    );
    camera.position
      .copy(target)
      .add(direction.normalize().multiplyScalar(distance));
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    if (controls.current) {
      controls.current.target.copy(target);
      controls.current.minDistance = distance * 0.73;
      controls.current.maxDistance = distance * 1.45;
      controls.current.update();
    }
    invalidate();
  }, [camera, invalidate, size.width, size.height, view]);
  return null;
}

function Studio() {
  const { gl, scene, invalidate } = useThree();
  useEffect(() => {
    const generator = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const environment = generator.fromScene(room, 0.04);
    const previous = scene.environment;
    // The Three.js scene is a mutable renderer resource, owned by this effect.
    // oxlint-disable-next-line react/immutability
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.45;
    invalidate();
    return () => {
      scene.environment = previous;
      room.dispose();
      environment.dispose();
      generator.dispose();
    };
  }, [gl, scene, invalidate]);
  return (
    <>
      <hemisphereLight args={["#eff1df", "#323931", 0.6]} />
      <directionalLight
        position={[-3, 8, 5]}
        intensity={2}
        color="#fff1d6"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-6}
        shadow-camera-right={6}
        shadow-camera-top={6}
        shadow-camera-bottom={-6}
        shadow-normalBias={0.025}
        shadow-bias={-0.00015}
        shadow-radius={3}
      />
      <directionalLight position={[5, 4, -4]} intensity={1.8} color="#c9ded6" />
      <directionalLight position={[1, 3, 7]} intensity={0.5} color="#f2dfb9" />
      <mesh rotation-x={-Math.PI / 2} position-y={-0.005} receiveShadow>
        <planeGeometry args={[200, 200]} />
        <shadowMaterial transparent opacity={0.3} />
      </mesh>
      <fog attach="fog" args={["#171e1d", 22, 65]} />
    </>
  );
}

function Unavailable() {
  return (
    <div className={styles.fallback} role="status">
      The 3D table needs WebGL. Please try a browser with hardware acceleration
      enabled.
    </div>
  );
}

class SceneBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <Unavailable /> : this.props.children;
  }
}

/** Optional responsive showcase. The model can also be used without this viewer. */
export default function BlackJackTableScene({
  className = "",
  onBack,
  tableProps,
}: BlackJackTableSceneProps) {
  const [view, setView] = useState<View>("front");
  const [reset, setReset] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  function selectView(next: View) {
    setView(next);
    setReset((value) => value + 1);
  }
  return (
    <section
      className={`${styles.scene} ${className}`}
      aria-label="Blackjack table preview"
    >
      <header className={styles.header}>
        {onBack && (
          <button type="button" className={styles.back} onClick={onBack}>
            <span aria-hidden="true">←</span> Lobby
          </button>
        )}
        <h1 className={styles.title} tabIndex={-1} ref={title}>
          <BlackJackLogo className={styles.logo} />
        </h1>
        <span className={styles.detail}>THE TABLE</span>
      </header>
      <div
        className={styles.viewport}
        role="img"
        aria-label="A semicircular emerald felt blackjack table with a thick dark leather rail, brass trim, and a curved pedestal bearing the Black Jack logo."
      >
        <SceneBoundary>
          <Canvas
            shadows={{ type: PCFShadowMap }}
            dpr={[1, 2]}
            frameloop="demand"
            camera={{ fov: 38, near: 0.1, far: 150, position: [2, 7, 11] }}
            gl={{
              antialias: true,
              alpha: false,
              toneMapping: ACESFilmicToneMapping,
              toneMappingExposure: 1,
            }}
            fallback={<Unavailable />}
          >
            <color attach="background" args={["#171e1d"]} />
            <Studio />
            <CameraRig key={reset} view={view} />
            <BlackJackTable {...tableProps} />
          </Canvas>
        </SceneBoundary>
      </div>
      <footer className={styles.footer}>
        <p className={styles.caption}>
          EMERALD FELT <span>·</span> LEATHER <span>·</span> BRASS
        </p>
        <fieldset className={styles.views} aria-label="Table camera views">
          <button
            type="button"
            aria-pressed={view === "front"}
            onClick={() => selectView("front")}
          >
            Front view
          </button>
          <button
            type="button"
            aria-pressed={view === "top"}
            onClick={() => selectView("top")}
          >
            Tabletop
          </button>
        </fieldset>
        <p className={styles.hint}>
          Drag to look around <span>·</span> Scroll to zoom
        </p>
      </footer>
    </section>
  );
}
