// The studio every table shares: warm pendant light, room reflections, the
// dark floor and fog; the frame pacer that renders on demand; and a fallback
// when the browser has no WebGL. Each game's stage adds its own camera,
// table and Delphine.

import { useThree } from "@react-three/fiber";
import { Component, type ReactNode, useEffect } from "react";
import { PMREMGenerator } from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/** Lights, reflections, floor and fog. */
export function Studio() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const generator = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const environment = generator.fromScene(room, 0.04);
    const previous = scene.environment;
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.4;
    return () => {
      scene.environment = previous;
      room.dispose();
      environment.dispose();
      generator.dispose();
    };
  }, [gl, scene]);
  return (
    <>
      <hemisphereLight args={["#f3eedd", "#2d3530", 0.55]} />
      {/* A warm key light over the table, like a pendant lamp. */}
      <spotLight
        position={[0, 11, 2.5]}
        angle={0.62}
        penumbra={0.7}
        intensity={140}
        distance={30}
        color="#ffe8c4"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0002}
      />
      <directionalLight position={[-4, 7, 6]} intensity={1.1} color="#fff1d6" />
      <directionalLight position={[5, 5, -5]} intensity={1.4} color="#bcd6cf" />
      <mesh rotation-x={-Math.PI / 2} position-y={-0.005} receiveShadow>
        <planeGeometry args={[200, 200]} />
        <meshStandardMaterial color="#0e1514" roughness={1} />
      </mesh>
      <fog attach="fog" args={["#0b1110", 14, 40]} />
    </>
  );
}

export function Unavailable() {
  return (
    <div className="stage-fallback" role="status">
      The 3D table needs WebGL. The game still works below.
    </div>
  );
}

export class StageBoundary extends Component<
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

/**
 * Renders on demand: an idle table redraws at about 20 frames a second (the
 * dealer breathes), and the dealer asks for every frame while she moves or
 * talks (Dealer3D calls invalidate). It saves battery, and keeps the page
 * responsive on slow GPUs. A sustained slow frame rate drops the pixel ratio.
 */
export function Pacer() {
  const { invalidate, setDpr } = useThree();
  useEffect(() => {
    let last = performance.now();
    let slow = 0;
    const timer = window.setInterval(() => {
      const now = performance.now();
      slow = now - last > 120 ? slow + 1 : Math.max(0, slow - 1);
      last = now;
      if (slow > 20) {
        setDpr(1);
        slow = 0;
      }
      invalidate();
    }, 50);
    return () => window.clearInterval(timer);
  }, [invalidate, setDpr]);
  return null;
}
