import React, { useEffect, useRef, useState } from 'react';

export type MotionMode = 'fade' | 'zoom' | 'forward' | 'backward';

export interface AnimatedSwitchProps {
  viewKey: string | number;
  mode?: MotionMode;
  className?: string;
  children: React.ReactNode;
}

const EXIT_MS = 145;
const ENTER_MS = 280;

export const AnimatedSwitch: React.FC<AnimatedSwitchProps> = ({
  viewKey,
  mode = 'fade',
  className = '',
  children,
}) => {
  const [displayedKey, setDisplayedKey] = useState(viewKey);
  const [phase, setPhase] = useState<'idle' | 'exiting' | 'entering'>('idle');
  const [activeMode, setActiveMode] = useState<MotionMode>(mode);
  const frozenRef = useRef<React.ReactNode>(children);

  if (viewKey === displayedKey && phase !== 'exiting') {
    frozenRef.current = children;
  }

  useEffect(() => {
    if (viewKey === displayedKey) return;
    setActiveMode(mode);
    setPhase('exiting');

    let enterTimer: number | undefined;
    const exitTimer = window.setTimeout(() => {
      setDisplayedKey(viewKey);
      setPhase('entering');
      enterTimer = window.setTimeout(() => {
        setPhase('idle');
      }, ENTER_MS);
    }, EXIT_MS);

    return () => {
      window.clearTimeout(exitTimer);
      if (enterTimer !== undefined) window.clearTimeout(enterTimer);
    };
  }, [viewKey, displayedKey, mode]);

  const phaseClass =
    phase === 'exiting'
      ? `cb-motion-exiting-${activeMode}`
      : phase === 'entering'
        ? `cb-motion-enter-${activeMode}`
        : '';

  const content =
    phase === 'exiting' && viewKey !== displayedKey
      ? frozenRef.current
      : children;

  return (
    <div className={`cb-motion-stage ${phaseClass} ${className}`}>
      {content}
    </div>
  );
};
