import * as React from 'react';
import CrazyGLWrapper, {
	useContent,
	useHeroReady,
	type HeroComponentProps,
} from '@crazygl/core';
import metadata from './metadata.json';
import './style.css';

/* ─────────────────────────────────────────────────────────────────────────
   Vaporwave Dashboard Sunset

   Concept
     A product screenshot floats above a magenta perspective grid floor.
     A large slatted sun glows on the horizon (yellow → orange → magenta).
     The grid scrolls forward, giving a gentle "driving toward the sunset"
     feel. No floor reflection — the emissive grid lines sit cleanly on
     the sky, keeping the composition graphic and uncluttered.

   Physics / signal
     - Grid floor: a single horizontal plane at y=0. The shader samples
       world XZ — at each fragment we compute `fract(x * density)` and
       `fract(z * density)`, then carve grid lines via
         lineMask = 1 - smoothstep(0, lineWidth, abs(fract - 0.5))
       Line width is driven by `fwidth(coord)` so the lines stay roughly
       constant THICKNESS in screen pixels regardless of how far away
       they are — without it the near lines are blocky and the far lines
       moire. Lines also fade with distance to avoid the moire-from-infinity
       problem at the horizon. This is the standard
       "Inigo Quilez analytical grid" recipe.
     - Sun: a screen-aligned quad behind the grid. The shader builds:
         disc      = smoothstep(R+e, R-e, length(uv - sunCenter))
         vertical  = a yellow→orange→magenta gradient along the disc
         slats     = 1 - smoothstep(0, blurWidth,
                                    abs(fract(uv.y * stripeFreq) - 0.5))
       The slats only apply BELOW the disc's vertical midpoint (so the
       top of the sun stays clean and the slats grow thicker as they
       descend — that's the canonical look, not evenly spaced full-disc).
       A halo glow is added via 1/length^1.2 falloff outside the disc.
     - Sky: a vertical gradient from `skyTop` at the top of the hero to
       `skyMiddle` at the horizon. Rendered as a screen-aligned quad
       behind everything else.
     - Screenshot: a flat PlaneGeometry, scaled to the texture's
       intrinsic aspect, with `MeshBasicMaterial({ transparent: true })`.
       Tilted around X by `screenshotTilt` (negative tilts top toward
       camera). Floats above the horizon in the upper half of the frame.
     - Parallax: pointer drives a small camera-target sway AND a
       slightly larger screenshot rotation, so the foreground card
       reads as closer than the bg.

   Coordinate spaces
     world         — three world units. Camera at (0, 1.4, 5),
                     lookAt(0, 0.7, 0). Grid plane at y=0,
                     stretches from z=+4 (near) to z=-200 (horizon).
     gridWorldUV   — world (x, z) coordinates on the floor plane.
                     Pure world space, no normalisation; density is
                     "lines per world unit" so it stays consistent
                     regardless of camera distance.
     gridScrollZ   — animated offset added to z inside the grid shader
                     so the grid pattern drifts toward the camera at
                     `gridSpeed` world-units per second.
     sky/sun uv    — normalised [0..1] screen UVs on the bg quad,
                     with aspect-correction so the sun stays circular
                     at any canvas aspect.
     u_input       — wrapper pointer (0..1, top-left origin). Y is
                     flipped vs three.js camera Y conventions.

   References
     - Inigo Quilez "filter: box of points" grid / analytical AA:
       https://iquilezles.org/articles/filterableprocedurals/
     - Daniel Ilett "Synthwave grid + sun" tutorial series — the slat
       construction follows the disc × stripe-mask pattern in that
       series and in classic shadertoy synthwave demos.
     - Three.js PlaneGeometry + ShaderMaterial canonical patterns.
   ───────────────────────────────────────────────────────────────────────── */

const SunsetStage = React.lazy(() => import('./SunsetStage'));

function VaporwaveSunsetHero(props: HeroComponentProps) {
	const {
		size,
		input,
		seed,
		reducedMotion,
		rootRef,
		// Screenshot
		screenshot = 'https://crazygl.com/samples/screenshot-dashboard-dark.avif',
		screenshotX = -2.3,
		screenshotY = -0.05,
		screenshotZ = 1,
		screenshotScale = 1.1,
		screenshotTilt = -7,
		screenshotRotationY = 14,
		// Grid
		gridColor = '#ff3df0',
		gridBaseColor = '#0a0420',
		gridDensity = 8,
		gridSpeed = 0.1,
		// Sun & sky
		sunColor1 = '#ffe45e',
		sunColor2 = '#ff2e92',
		sunSize = 0.25,
		sunStripeFreq = 11.5,
		sunX = 0.5,
		sunY = 0.5,
		sunIntensity = 1,
		skyTop = '#180034',
		skyMiddle = '#7a1078',
		// Motion
		parallaxStrength = 0.58,
		// Background
		transparentBackground = false,
	} = props as any;

	const content = useContent(props);
	useHeroReady(props);
	const [mounted, setMounted] = React.useState(false);
	React.useEffect(() => setMounted(true), []);

	return (
		<>
			<crazygl-stage
				style={
					{
						background: transparentBackground ? 'transparent' : '#0a0420',
					} as React.CSSProperties
				}
			>
				{mounted ? (
					<React.Suspense fallback={null}>
						<SunsetStage
							rootRef={rootRef}
							size={size}
							input={input}
							seed={seed}
							reducedMotion={reducedMotion}
							screenshot={screenshot}
							screenshotX={screenshotX}
							screenshotY={screenshotY}
							screenshotZ={screenshotZ}
							screenshotScale={screenshotScale}
							screenshotTilt={screenshotTilt}
							screenshotRotationY={screenshotRotationY}
							gridColor={gridColor}
							gridBaseColor={gridBaseColor}
							gridDensity={gridDensity}
							gridSpeed={gridSpeed}
							sunColor1={sunColor1}
							sunColor2={sunColor2}
							sunSize={sunSize}
							sunStripeFreq={sunStripeFreq}
							sunX={sunX}
							sunY={sunY}
							sunIntensity={sunIntensity}
							skyTop={skyTop}
							skyMiddle={skyMiddle}
							parallaxStrength={parallaxStrength}
							transparentBackground={transparentBackground}
						/>
					</React.Suspense>
				) : null}
			</crazygl-stage>
			<crazygl-content>
				<div className="crazygl-vws-content">{content.node}</div>
			</crazygl-content>
		</>
	);
}

export { metadata };
export default function VaporwaveSunset(props: any) {
	return <CrazyGLWrapper hero={VaporwaveSunsetHero} metadata={metadata as any} {...props} />;
}
