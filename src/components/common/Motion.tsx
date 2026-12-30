import React, { useCallback, useEffect, useRef, useState } from 'react';

export type MotionMode = 'fade' | 'zoom' | 'forward' | 'backward';

export interface AnimatedSwitchProps {
  viewKey: string | number;
  mode?: MotionMode;
  className?: string;
  children: React.ReactNode;
}

const EXIT_MS_BY_MODE: Record<MotionMode, number> = {
  fade: 260,
  zoom: 280,
  forward: 220,
  backward: 220,
};

const ENTER_MS_BY_MODE: Record<MotionMode, number> = {
  fade: 520,
  zoom: 560,
  forward: 440,
  backward: 440,
};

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

    const exitMs = EXIT_MS_BY_MODE[mode];
    const enterMs = ENTER_MS_BY_MODE[mode];

    let enterTimer: number | undefined;
    const exitTimer = window.setTimeout(() => {
      setDisplayedKey(viewKey);
      setPhase('entering');
      enterTimer = window.setTimeout(() => {
        setPhase('idle');
      }, enterMs);
    }, exitMs);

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

export interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  staggerIndex?: number;
}

/**
 * Tactile frosted-glass card with cursor-reactive specular sheen (Codrops / MetaLab craft).
 * Updates CSS custom properties directly on the DOM node with zero React re-renders.
 */
export const SpotlightCard: React.FC<SpotlightCardProps> = ({
  staggerIndex,
  className = '',
  style,
  onMouseMove,
  onMouseLeave,
  children,
  ...rest
}) => {
  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
      e.currentTarget.style.setProperty('--spot-opacity', '1');
      onMouseMove?.(e);
    },
    [onMouseMove],
  );

  const handleMouseLeave = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.currentTarget.style.setProperty('--spot-opacity', '0');
      onMouseLeave?.(e);
    },
    [onMouseLeave],
  );

  const mergedStyle: React.CSSProperties =
    typeof staggerIndex === 'number'
      ? ({
          '--cb-stagger': Math.min(staggerIndex, 8),
          ...style,
        } as React.CSSProperties)
      : style ?? {};

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={mergedStyle}
      className={`cb-spotlight ${
        typeof staggerIndex === 'number' ? 'cb-stagger-item' : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};
