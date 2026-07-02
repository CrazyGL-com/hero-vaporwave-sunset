import * as React from 'react';
interface StageProps {
    rootRef: React.RefObject<HTMLElement | null>;
    size: {
        width: number;
        height: number;
        dpr: number;
    };
    input: {
        x: number;
        y: number;
        active: boolean;
    };
    seed: number;
    reducedMotion: boolean;
    screenshot: string;
    screenshotX: number;
    screenshotY: number;
    screenshotZ: number;
    screenshotScale: number;
    screenshotTilt: number;
    screenshotRotationY: number;
    gridColor: string;
    gridBaseColor: string;
    gridDensity: number;
    gridSpeed: number;
    sunColor1: string;
    sunColor2: string;
    sunSize: number;
    sunStripeFreq: number;
    sunX: number;
    sunY: number;
    sunIntensity: number;
    skyTop: string;
    skyMiddle: string;
    parallaxStrength: number;
    transparentBackground: boolean;
}
export default function SunsetStage(props: StageProps): import("react/jsx-runtime").JSX.Element;
export {};
