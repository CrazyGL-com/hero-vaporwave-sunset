import { jsx as _jsx } from "react/jsx-runtime";
import * as React from 'react';
import * as THREE from 'three';
import { useHeroAnimationFrame, useHeroAssetGate } from '@crazygl/core';
/* ──────────────────────────────────────────────────────────────────────
   SKY + SUN shader (full-screen quad, drawn behind everything else)

   Coordinate spaces:
     vUv     — 0..1 across the screen quad, origin bottom-left
               (three.js PlaneGeometry default UVs).
     auv     — aspect-corrected UVs: x centred at 0, y in [0..1].
               Used so the sun disc reads as a perfect circle at any
               canvas aspect ratio.
     sunCtr  — (0, horizonY). Sun centred horizontally, vertically
               sitting roughly on the horizon line.
   ────────────────────────────────────────────────────────────────────── */
const SKY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.999, 1.0);
}`;
const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2  u_resolution;
uniform vec3  u_skyTop;
uniform vec3  u_skyMiddle;
uniform vec3  u_sunColor1;       // top of sun gradient (yellow)
uniform vec3  u_sunColor2;       // bottom of sun gradient (magenta)
uniform float u_sunSize;         // disc radius in NDC-height units
uniform float u_sunStripeFreq;   // venetian-blind slat frequency (0 disables)
uniform float u_horizonY;        // horizon Y in screen UV (0..1)
uniform float u_sunOffsetX;      // sun X offset (NDC-height units)
uniform float u_sunOffsetY;      // sun Y offset (NDC-height units)
uniform float u_sunIntensity;    // multiplier on sun disc + halo contribution
uniform float u_transparent;     // 0/1 — skip sky gradient when on

void main() {
	// Aspect-corrected UVs so the sun stays circular regardless of canvas
	// aspect. Y stays in [0..1] (canonical), X is centred and scaled by
	// canvas aspect so distances along X are in the same units as Y.
	float aspect = u_resolution.x / max(u_resolution.y, 1.0);
	vec2 auv;
	auv.x = (vUv.x - 0.5) * aspect;
	auv.y = vUv.y;

	// Sun centre — sun sits with its centre slightly ABOVE the horizon
	// so the bottom slats fall right at the horizon line. Pure
	// vaporwave composition. User-driven (sunX, sunY) offsets nudge
	// it from this base composition. sunY default of 0.5 maps to "no
	// shift" so the canonical composition survives at defaults.
	float sunCenterY = u_horizonY + u_sunSize * 0.55 + (u_sunOffsetY - 0.5);
	vec2 sunCtr = vec2(u_sunOffsetX, sunCenterY);

	// Distance from sun centre in NDC-height units.
	float d = length(auv - sunCtr);

	// Disc mask with analytical AA.
	float e = max(0.002, 0.003);
	float disc = smoothstep(u_sunSize + e, u_sunSize - e, d);

	// Vertical gradient INSIDE the disc — yellow at top, magenta at bottom.
	// tGrad is 0 at the disc top, 1 at the disc bottom.
	float tGrad = clamp(((sunCtr.y + u_sunSize) - auv.y) / (2.0 * u_sunSize), 0.0, 1.0);
	// Three-stop gradient: top color → midpoint (warm orange) → bottom color
	// to hit the canonical "yellow top → orange mid → magenta bottom" look
	// without needing a third user-facing colour stop.
	vec3 sunMid = mix(u_sunColor1, u_sunColor2, 0.55);
	vec3 sunCol;
	if (tGrad < 0.55) {
		sunCol = mix(u_sunColor1, sunMid, tGrad / 0.55);
	} else {
		sunCol = mix(sunMid, u_sunColor2, (tGrad - 0.55) / 0.45);
	}

	// Venetian-blind slats — only in the LOWER 60% of the sun, with the
	// "gap" thickness growing toward the bottom. This matches every
	// vaporwave sunset reference: the top half of the sun stays clean,
	// the bottom half is cut by horizontal black stripes that get fatter
	// as they go down. Frequency is per disc-height.
	float slatMask = 1.0;
	if (u_sunStripeFreq > 0.01) {
		// Local Y inside the disc, 0 at top, 1 at bottom.
		float ly = clamp(((sunCtr.y + u_sunSize) - auv.y) / (2.0 * u_sunSize), 0.0, 1.0);
		// Slats only kick in below 0.45 (top of disc clean).
		float slatActive = smoothstep(0.42, 0.55, ly);
		// Slat thickness ramps from 0.0 (no gap) at 0.55 to ~0.5 (50% gap)
		// at the bottom of the disc.
		float thickness = mix(0.05, 0.55, smoothstep(0.55, 1.0, ly));
		// Per-stripe coordinate, multiplied by frequency.
		float s = fract(ly * u_sunStripeFreq);
		// Stripe mask: 0 inside the gap, 1 outside. We carve the gap by
		// keeping values where |s - 0.5| > thickness/2 (i.e. the
		// "stripe" portion, away from the centre of each period).
		float gap = 1.0 - smoothstep(0.5 - thickness * 0.5 - 0.02,
		                             0.5 - thickness * 0.5,
		                             abs(s - 0.5)) * slatActive;
		slatMask = gap;
	}

	// Halo glow — additive falloff outside the disc, gives the sun the
	// "burning bright" feel without needing a real bloom pass. 1/d^1.2
	// is gentler than 1/d^2 and reads as photographic halo.
	float haloD = max(d, u_sunSize);
	float halo = u_sunSize / pow(haloD, 1.2) * 0.20;
	halo *= smoothstep(0.0, 0.05, auv.y - u_horizonY + 0.08); // fade halo below horizon
	vec3 haloCol = mix(u_sunColor2, u_sunColor1, 0.3) * halo;

	// Sky gradient — purple at the top, magenta near the horizon, then
	// darken sharply BELOW the horizon so the floor visually separates
	// from the sky.
	vec3 skyCol;
	if (vUv.y > u_horizonY) {
		float t = (vUv.y - u_horizonY) / max(1.0 - u_horizonY, 1e-4);
		// Apply a soft curve so the magenta band hugs the horizon.
		float tCurve = pow(t, 0.7);
		skyCol = mix(u_skyMiddle, u_skyTop, tCurve);
	} else {
		// Below the horizon — fade quickly to deep navy/black. The grid
		// floor draws on top of this anyway; we just don't want a bright
		// halo bleeding under the floor.
		float t = (u_horizonY - vUv.y) / max(u_horizonY, 1e-4);
		skyCol = mix(u_skyMiddle, vec3(0.02, 0.01, 0.05), smoothstep(0.0, 0.25, t));
	}

	// Composite — sun disc opaque over sky, halo additive outside.
	// Intensity multiplier scales the disc/slat coverage AND the halo so
	// the user can dim the sun to a soft ghost or punch it to a blazing
	// star without changing colours.
	float sunCoverage = clamp(disc * slatMask * u_sunIntensity, 0.0, 1.0);
	vec3 finalCol = mix(skyCol, sunCol, sunCoverage);
	finalCol += haloCol * u_sunIntensity;

	// Subtle vignette so the corners of the sky read as deeper space.
	vec2 vUvC = vUv - 0.5;
	float vig = 1.0 - dot(vUvC, vUvC) * 0.55;
	finalCol *= vig;

	// Sun alpha used by the transparent-background path. Halo bleeds into
	// the alpha so the magenta glow still spills around the disc when the
	// sky is dropped.
	float sunAlpha = clamp((disc * slatMask + halo * 1.4) * u_sunIntensity, 0.0, 1.0);

	if (u_transparent > 0.5) {
		// Transparent-bg mode: drop the sky gradient (alpha=0) entirely
		// but keep the sun + halo.
		float a = sunAlpha;
		vec3 outCol = mix(haloCol / max(halo + 1e-4, 1e-4) * 0.2, sunCol, sunCoverage);
		gl_FragColor = vec4(outCol * a, a);
	} else {
		// Default: opaque sky covering the full canvas. The grid plane
		// is now additive over this sky (no floor reflection), so we
		// keep the sky opaque below the horizon too — the line/halo
		// contributions paint on top.
		gl_FragColor = vec4(finalCol, 1.0);
	}
}`;
/* ──────────────────────────────────────────────────────────────────────
   GRID FLOOR shader

   Drawn on a horizontal PlaneGeometry rotated -90° around X. The
   plane is large (stretches from near the camera to far past the
   horizon). We sample WORLD (x, z) and carve grid lines with
   `fract` + `fwidth` for distance-independent AA.

   Coordinate spaces:
     vWorld.x  — world X on the floor plane.
     vWorld.z  — world Z on the floor plane (negative ahead of camera).
     u_scroll  — animated Z offset so the grid scrolls toward the
                 camera over time. Subtracted from world Z before the
                 fract() so positive scroll = grid moving forward.
   ────────────────────────────────────────────────────────────────────── */
const GRID_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
	vec4 worldPos = modelMatrix * vec4(position, 1.0);
	vWorld = worldPos.xyz;
	gl_Position = projectionMatrix * viewMatrix * worldPos;
}`;
const GRID_FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorld;
uniform vec3  u_lineColor;
uniform vec3  u_baseColor;
uniform float u_density;          // grid cells across the visible near-field
uniform float u_scroll;           // world units the grid has scrolled forward
uniform float u_horizonFadeStart; // |z| where fading begins
uniform float u_horizonFadeEnd;   // |z| where lines fully fade out

// Analytical-AA grid mask. iq's "filterable procedurals" approach.
//   ref: https://iquilezles.org/articles/filterableprocedurals/
//   ref: https://danielilett.com/2021-07-24-tut5-22-sunset-sailor/
//
// lineHalfWidth is in WORLD-space coord units (matches the coord
// space we sample in). Don't use fwidth() — software/headless WebGL
// reports unreliable derivatives across drivers and this hero was
// rendering blank floors because of it. The non-AA-perfect version
// here uses an explicit half-width that's also softened a touch at
// the edge for cheap AA.
float gridMask(vec2 coord, float lineHalfWidth) {
	vec2 d = abs(fract(coord) - 0.5);
	// Distance from each axis to the nearest line midline.
	// We want lines AT integer coordinates, so 0.5 is the midpoint
	// of the gap, and 0 (i.e. fract=0 or fract=1) is the line itself.
	// Use 0.5 - d so distance is 0 ON the line and 0.5 in the gap.
	vec2 lineD = 0.5 - d;
	float nearest = min(lineD.x, lineD.y);
	float aa = lineHalfWidth * 0.35;
	return 1.0 - smoothstep(lineHalfWidth - aa, lineHalfWidth + aa, nearest);
}

void main() {
	// World coords with scroll applied to Z so the grid drifts toward the
	// camera. X is not scrolled — vaporwave grids slide forward, not sideways.
	float wx = vWorld.x;
	float wz = vWorld.z + u_scroll;

	// Cell size = how many WORLD UNITS between adjacent lines. u_density
	// is "cells across the visible near-field" — divide a nominal
	// near-field span (~8 units wide) by that to get the cell size, then
	// invert when we sample. Result: at default u_density=8 we get a
	// 1-world-unit cell, lines every meter, which reads as a clean
	// runway from the default camera framing.
	float cellSize = 8.0 / max(u_density, 1.0);
	vec2 coord = vec2(wx, wz) / cellSize;

	// 2.5 px line width — wide enough to read on retina + headless,
	// thin enough to keep the "wireframe" look. Boost slightly closer
	// to the camera so the near grid pops.
	float radial = length(vec2(wx, -wz));
	// Line half-width in coord-units. We grow it with distance so that
	// lines stay roughly constant in screen-space thickness as the floor
	// recedes. 0.012 near the camera grows to ~0.11 at the horizon —
	// thin enough to keep the wireframe look, fat enough to remain
	// visible without depending on fwidth() (software WebGL ships
	// unreliable derivatives across drivers).
	float lineHW = 0.012 + radial * 0.003;
	float mask = gridMask(coord, lineHW);

	// Distance fade — fade lines smoothly out at the horizon so we don't
	// moire and so the lines visually meet the sun line.
	float fade = 1.0 - smoothstep(u_horizonFadeStart, u_horizonFadeEnd, radial);
	// Plus a gentle 1/(1+d/c) so middle distances dim too, giving depth.
	fade *= 1.0 / (1.0 + radial * 0.015);

	// Soft halo around lines — same coord, looser threshold. Sells the
	// "glowing neon" look without a separate bloom pass.
	vec2 grid2 = abs(fract(coord - 0.5) - 0.5);
	float haloMask = pow(1.0 - smoothstep(0.0, 0.30, min(grid2.x, grid2.y)), 3.0);

	// Emissive lines only. The floor plane itself is TRANSPARENT — only
	// the grid lines and their neon halo emit light, additively blended
	// against the sky. No base colour, no horizon blend mask, no opaque
	// fill: the perspective grid reads as glowing neon wireframe sitting
	// on empty space, exactly the brief.
	vec3 lineCol = u_lineColor * 1.4;
	float lineAlpha = mask * fade;
	float haloAlpha = haloMask * fade * 0.30;

	// Combine line and halo contributions. We output a premultiplied
	// colour so additive blending in three.js (AdditiveBlending) reads
	// the light contribution directly without an extra alpha channel.
	vec3 emissive = lineCol * lineAlpha + u_lineColor * haloAlpha;

	gl_FragColor = vec4(emissive, lineAlpha + haloAlpha);
}`;
/* ──────────────────────────────────────────────────────────────────────
   SCREENSHOT — flat, untextured-by-Three plane carrying the user's
   product image. No floor reflection: the grid sits on transparent
   space and only the emissive grid lines are visible against the sky.
   ────────────────────────────────────────────────────────────────────── */
export default function SunsetStage(props) {
    const { rootRef, size, input, reducedMotion, screenshot, screenshotX, screenshotY, screenshotZ, screenshotScale, screenshotTilt, screenshotRotationY, gridColor, gridBaseColor, gridDensity, gridSpeed, sunColor1, sunColor2, sunSize, sunStripeFreq, sunX, sunY, sunIntensity, skyTop, skyMiddle, parallaxStrength, transparentBackground, } = props;
    const canvasRef = React.useRef(null);
    const rendererRef = React.useRef(null);
    const sceneRef = React.useRef(null);
    const cameraRef = React.useRef(null);
    // Two scenes: sky/sun is drawn first with autoClear off, then the main
    // scene draws on top. Simpler approach: put the sky quad and sun in
    // the main scene at a very large negative depth via renderOrder, and
    // let three handle it.
    const skyMatRef = React.useRef(null);
    const skyMeshRef = React.useRef(null);
    const gridMatRef = React.useRef(null);
    const gridMeshRef = React.useRef(null);
    const screenshotMeshRef = React.useRef(null);
    const screenshotMatRef = React.useRef(null);
    const screenshotTexRef = React.useRef(null);
    const screenshotAspectRef = React.useRef(16 / 9);
    // Refs the rAF loop reads each frame.
    const inputXRef = React.useRef(0.5);
    const inputYRef = React.useRef(0.5);
    const tiltXRef = React.useRef(0);
    const tiltYRef = React.useRef(0);
    const scrollRef = React.useRef(0);
    const screenshotXRef = React.useRef(0);
    const screenshotYRef = React.useRef(0);
    const screenshotZRef = React.useRef(0);
    const screenshotScaleRef = React.useRef(1);
    const screenshotTiltRef = React.useRef(0);
    const screenshotRotationYRef = React.useRef(0);
    const parallaxStrengthRef = React.useRef(0.5);
    const gridSpeedRef = React.useRef(0.1);
    const transparentRef = React.useRef(false);
    // One-time renderer + scene setup.
    React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas)
            return;
        const renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: true,
            alpha: true,
            premultipliedAlpha: false,
            powerPreference: 'high-performance',
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setClearColor(0x000000, 0);
        rendererRef.current = renderer;
        const scene = new THREE.Scene();
        sceneRef.current = scene;
        // Camera: roughly at eye level over a runway. Looking slightly down
        // so the horizon is in the upper-middle of the frame and the grid
        // fills the lower half. Y=0.6 puts the eye-line just above the
        // floor — gives the iconic vaporwave low-angle runway feel.
        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 400);
        camera.position.set(0, 0.85, 4.5);
        camera.lookAt(0, 0.85, -5);
        cameraRef.current = camera;
        // ── Sky + sun quad. Rendered as a full-screen quad in clip space
        //    (vertex shader writes gl_Position directly). Behind everything.
        const skyGeom = new THREE.PlaneGeometry(2, 2);
        const skyMat = new THREE.ShaderMaterial({
            vertexShader: SKY_VERT,
            fragmentShader: SKY_FRAG,
            uniforms: {
                u_resolution: { value: new THREE.Vector2(1, 1) },
                u_skyTop: { value: new THREE.Color('#180034') },
                u_skyMiddle: { value: new THREE.Color('#7a1078') },
                u_sunColor1: { value: new THREE.Color('#ffe45e') },
                u_sunColor2: { value: new THREE.Color('#ff2e92') },
                u_sunSize: { value: 0.42 },
                u_sunStripeFreq: { value: 9.0 },
                u_horizonY: { value: 0.5 },
                u_sunOffsetX: { value: 0.0 },
                u_sunOffsetY: { value: 0.5 },
                u_sunIntensity: { value: 1.0 },
                u_transparent: { value: 0.0 },
            },
            depthTest: false,
            depthWrite: false,
            transparent: true,
        });
        const skyMesh = new THREE.Mesh(skyGeom, skyMat);
        // Render first. Setting `frustumCulled = false` because we bypass
        // the camera matrix in the vertex shader.
        skyMesh.frustumCulled = false;
        skyMesh.renderOrder = -100;
        scene.add(skyMesh);
        skyMatRef.current = skyMat;
        skyMeshRef.current = skyMesh;
        // ── Grid floor. A 200 x 400 plane on y=0, stretching far ahead of
        //    the camera. Custom shader does the perspective grid.
        const gridGeom = new THREE.PlaneGeometry(200, 400, 1, 1);
        const gridMat = new THREE.ShaderMaterial({
            vertexShader: GRID_VERT,
            fragmentShader: GRID_FRAG,
            uniforms: {
                u_lineColor: { value: new THREE.Color('#ff3df0') },
                u_baseColor: { value: new THREE.Color('#0a0420') },
                u_density: { value: 8.0 },
                u_scroll: { value: 0.0 },
                u_horizonFadeStart: { value: 35.0 },
                u_horizonFadeEnd: { value: 90.0 },
            },
            // Additive emissive lines over a transparent floor. The grid
            // plane carries no opaque fill — only the neon line + halo
            // contributions blend ON TOP of the sky.
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const gridMesh = new THREE.Mesh(gridGeom, gridMat);
        gridMesh.rotation.x = -Math.PI / 2;
        gridMesh.position.y = 0;
        // Push the plane forward so the near edge is right under the camera.
        gridMesh.position.z = -100;
        gridMesh.renderOrder = -50;
        scene.add(gridMesh);
        gridMatRef.current = gridMat;
        gridMeshRef.current = gridMesh;
        return () => {
            renderer.dispose();
            if (skyMeshRef.current) {
                skyMeshRef.current.geometry.dispose();
                skyMeshRef.current.material.dispose();
            }
            if (gridMeshRef.current) {
                gridMeshRef.current.geometry.dispose();
                gridMeshRef.current.material.dispose();
            }
            if (screenshotMeshRef.current) {
                screenshotMeshRef.current.geometry.dispose();
                screenshotMeshRef.current.material.dispose();
            }
            screenshotTexRef.current?.dispose();
            screenshotTexRef.current = null;
            rendererRef.current = null;
            sceneRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // Resize.
    React.useEffect(() => {
        const renderer = rendererRef.current;
        const camera = cameraRef.current;
        const skyMat = skyMatRef.current;
        if (!renderer || !camera)
            return;
        const w = Math.max(1, Math.floor(size.width));
        const h = Math.max(1, Math.floor(size.height));
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        if (skyMat)
            skyMat.uniforms.u_resolution.value.set(w, h);
    }, [size.width, size.height]);
    // Live colour pushes (no rebuild — just uniform sets).
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_skyTop.value.set(skyTop);
    }, [skyTop]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_skyMiddle.value.set(skyMiddle);
    }, [skyMiddle]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_sunColor1.value.set(sunColor1);
    }, [sunColor1]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_sunColor2.value.set(sunColor2);
    }, [sunColor2]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_sunSize.value = sunSize;
    }, [sunSize]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_sunStripeFreq.value = sunStripeFreq;
    }, [sunStripeFreq]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_sunOffsetX.value = sunX;
    }, [sunX]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_sunOffsetY.value = sunY;
    }, [sunY]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_sunIntensity.value = sunIntensity;
    }, [sunIntensity]);
    React.useEffect(() => {
        const m = skyMatRef.current;
        if (m)
            m.uniforms.u_transparent.value = transparentBackground ? 1 : 0;
        transparentRef.current = transparentBackground;
    }, [transparentBackground]);
    // Grid colour + density live.
    React.useEffect(() => {
        const m = gridMatRef.current;
        if (m)
            m.uniforms.u_lineColor.value.set(gridColor);
    }, [gridColor]);
    React.useEffect(() => {
        const m = gridMatRef.current;
        if (m)
            m.uniforms.u_baseColor.value.set(gridBaseColor);
    }, [gridBaseColor]);
    React.useEffect(() => {
        const m = gridMatRef.current;
        if (m)
            m.uniforms.u_density.value = gridDensity;
    }, [gridDensity]);
    React.useEffect(() => {
        gridSpeedRef.current = gridSpeed;
    }, [gridSpeed]);
    // Screenshot offsets / scale / tilt → refs (read each frame).
    React.useEffect(() => { screenshotXRef.current = screenshotX; }, [screenshotX]);
    React.useEffect(() => { screenshotYRef.current = screenshotY; }, [screenshotY]);
    React.useEffect(() => { screenshotZRef.current = screenshotZ; }, [screenshotZ]);
    React.useEffect(() => { screenshotScaleRef.current = screenshotScale; }, [screenshotScale]);
    React.useEffect(() => { screenshotTiltRef.current = screenshotTilt; }, [screenshotTilt]);
    React.useEffect(() => { screenshotRotationYRef.current = screenshotRotationY; }, [screenshotRotationY]);
    React.useEffect(() => { parallaxStrengthRef.current = parallaxStrength; }, [parallaxStrength]);
    // Hold the hero "not ready" until the screenshot texture (a GL texture
    // the DOM can't observe) has settled — success, error, or no screenshot.
    const [assetReady, setAssetReady] = React.useState(false);
    useHeroAssetGate(assetReady);
    // Load the screenshot texture and build the screenshot mesh.
    // Aspect derived from the loaded texture; this re-runs on every
    // screenshot change.
    React.useEffect(() => {
        const scene = sceneRef.current;
        if (!scene)
            return;
        // Tear down previous meshes.
        const oldScreen = screenshotMeshRef.current;
        if (oldScreen) {
            scene.remove(oldScreen);
            oldScreen.geometry.dispose();
            oldScreen.material.dispose();
            screenshotMeshRef.current = null;
            screenshotMatRef.current = null;
        }
        screenshotTexRef.current?.dispose();
        screenshotTexRef.current = null;
        if (!screenshot) {
            setAssetReady(true);
            return;
        }
        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin('anonymous');
        let cancelled = false;
        loader.load(screenshot, (tex) => {
            if (cancelled) {
                tex.dispose();
                return;
            }
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.generateMipmaps = true;
            tex.anisotropy = 8;
            tex.needsUpdate = true;
            screenshotTexRef.current = tex;
            const img = tex.image;
            const w = img?.naturalWidth || img?.width || 1600;
            const h = img?.naturalHeight || img?.height || 900;
            const aspect = Math.max(0.1, w / h);
            screenshotAspectRef.current = aspect;
            // Build the screenshot plane. Base width ≈ 4 world units;
            // the rAF loop applies `screenshotScale` on top.
            const baseW = 4.0;
            const baseH = baseW / aspect;
            const ssGeom = new THREE.PlaneGeometry(baseW, baseH);
            const ssMat = new THREE.MeshBasicMaterial({
                map: tex,
                transparent: true,
                depthWrite: true,
            });
            const ssMesh = new THREE.Mesh(ssGeom, ssMat);
            ssMesh.renderOrder = 10;
            scene.add(ssMesh);
            screenshotMeshRef.current = ssMesh;
            screenshotMatRef.current = ssMat;
            setAssetReady(true);
        }, undefined, () => {
            // Failed to load — leave the scene without a screenshot, don't crash.
            if (!cancelled)
                setAssetReady(true);
        });
        return () => {
            cancelled = true;
        };
    }, [screenshot]);
    useHeroAnimationFrame(rootRef, ({ elapsed, delta }) => {
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        const camera = cameraRef.current;
        if (!renderer || !scene || !camera)
            return;
        const dt = reducedMotion ? 0 : Math.min(delta, 0.066);
        // Smoothed pointer parallax. Pointer input is 0..1; map to ±1.
        const ix = (input?.x ?? 0.5);
        const iy = (input?.y ?? 0.5);
        inputXRef.current += (ix - inputXRef.current) * Math.min(1, dt * 6);
        inputYRef.current += (iy - inputYRef.current) * Math.min(1, dt * 6);
        const px = inputXRef.current * 2 - 1;
        const py = inputYRef.current * 2 - 1;
        // Bg camera sway — smaller magnitude than the screenshot tilt so
        // the foreground card reads as closer than the bg.
        const ps = parallaxStrengthRef.current;
        const camTargetX = px * 0.35 * ps;
        const camTargetY = 0.85 + py * 0.12 * ps;
        camera.position.x = px * 0.12 * ps;
        camera.lookAt(camTargetX, camTargetY, -5);
        // Scroll the grid forward in world Z.
        scrollRef.current += dt * gridSpeedRef.current;
        // Keep scroll bounded so the float stays high-precision over long
        // sessions. The grid is periodic so wrapping at any multiple of
        // the line period is invisible.
        if (scrollRef.current > 1000)
            scrollRef.current -= 1000;
        const gridMat = gridMatRef.current;
        if (gridMat)
            gridMat.uniforms.u_scroll.value = scrollRef.current;
        // Place the screenshot. World position: centred at x = screenshotX,
        // y = (horizon-ish y) + screenshotY, z = -1.6 + screenshotZ (just
        // in front of the sun, well behind the camera). Tilt is around X
        // with extra parallax pitch driven by pointer Y; screenshotRotationY
        // rotates the card around the world Y axis (with pointer parallax
        // layered on top).
        const ssMesh = screenshotMeshRef.current;
        if (ssMesh) {
            const sx = screenshotXRef.current;
            const sy = screenshotYRef.current;
            const sz = screenshotZRef.current;
            const scale = Math.max(0.05, screenshotScaleRef.current);
            // Park the screenshot in the FOREGROUND, hovering above the
            // horizon line. Base Y = 1.5 (its centre lands roughly at
            // screen-y 0.45 with the default camera) and z = -1.6 so it
            // sits between the camera and the sun. The brief calls for
            // it to overlap the grid floor area (lower half), with the
            // sun visible above/around it.
            ssMesh.position.set(sx, 1.5 + sy, -1.6 + sz);
            ssMesh.scale.set(scale, scale, 1);
            // Tilt sign matches the dashboard-light-beam convention:
            // positive = top tilts away (pitch back). Three.js +X
            // rotation rotates +Y toward -Z, so we NEGATE.
            const baseTilt = (-screenshotTiltRef.current * Math.PI) / 180;
            const baseRotY = (screenshotRotationYRef.current * Math.PI) / 180;
            tiltXRef.current += (py * (Math.PI / 22.5) * ps - tiltXRef.current) * Math.min(1, dt * 5);
            tiltYRef.current += (px * (Math.PI / 36) * ps - tiltYRef.current) * Math.min(1, dt * 5);
            ssMesh.rotation.x = baseTilt + tiltXRef.current;
            ssMesh.rotation.y = baseRotY + tiltYRef.current;
        }
        // Subtle horizon ambient — pin the horizon at the camera's lookAt
        // y. We compute it from world coords. The horizon screen-y is
        // roughly where world (0, 0, -large) projects, which depends on
        // the camera. For visual purposes a fixed value works (we set
        // horizonY ≈ 0.5 at init); but as the camera tilts via pointer
        // we nudge it slightly to stay anchored.
        const skyMat = skyMatRef.current;
        if (skyMat) {
            // Tiny horizon drift from pointer parallax — keeps the sun on
            // the same eye-line as the camera-lookAt.
            const horizonShift = -py * 0.04 * ps;
            skyMat.uniforms.u_horizonY.value = 0.50 + horizonShift;
        }
        // Suppress unused warning on dt (used above but kept for clarity).
        void dt;
        void elapsed;
        renderer.render(scene, camera);
    });
    return (_jsx("canvas", { ref: canvasRef, className: "crazygl-vws-canvas", "aria-hidden": "true" }));
}
