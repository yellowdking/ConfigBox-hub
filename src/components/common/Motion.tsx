import React, { useCallback, useEffect, useRef, useState } from 'react';

export type MotionMode = 'fade' | 'zoom' | 'forward' | 'backward';

export interface AnimatedSwitchProps {
  viewKey: string | number;
  mode?: MotionMode;
  className?: string;
  children: React.ReactNode;
}

const EXIT_MS_BY_MODE: Record<MotionMode, number> = {
  fade: 300,
  zoom: 320,
  forward: 240,
  backward: 240,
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
  const [shownKey, setShownKey] = useState(viewKey);
  const [phase, setPhase] = useState<'idle' | 'exiting' | 'entering'>('idle');
  const [activeMode, setActiveMode] = useState<MotionMode>(mode);

  const shownKeyRef = useRef(viewKey);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Freeze currently visible content so the synchronous render when `viewKey`
  // changes NEVER flashes the incoming view before exit starts.
  const frozenNodeRef = useRef<React.ReactNode>(children);
  if (viewKey === shownKey && phase !== 'exiting') {
    frozenNodeRef.current = children;
  }

  const exitTimerRef = useRef<number | undefined>(undefined);
  const enterTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== undefined) {
        window.clearTimeout(exitTimerRef.current);
      }
      if (enterTimerRef.current !== undefined) {
        window.clearTimeout(enterTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (viewKey === shownKeyRef.current) {
      if (exitTimerRef.current !== undefined) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = undefined;
        const enterMs = ENTER_MS_BY_MODE[modeRef.current];
        setPhase('entering');
        enterTimerRef.current = window.setTimeout(() => {
          enterTimerRef.current = undefined;
          setPhase('idle');
        }, enterMs);
      }
      return;
    }

    if (exitTimerRef.current !== undefined) {
      window.clearTimeout(exitTimerRef.current);
    }
    if (enterTimerRef.current !== undefined) {
      window.clearTimeout(enterTimerRef.current);
    }

    const nextMode = modeRef.current;
    const exitMs = EXIT_MS_BY_MODE[nextMode];
    const enterMs = ENTER_MS_BY_MODE[nextMode];

    setActiveMode(nextMode);
    setPhase('exiting');

    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = undefined;
      shownKeyRef.current = viewKey;
      setShownKey(viewKey);
      setPhase('entering');

      enterTimerRef.current = window.setTimeout(() => {
        enterTimerRef.current = undefined;
        setPhase('idle');
      }, enterMs);
    }, exitMs);
  }, [viewKey]);

  const isWaitingForSwap = viewKey !== shownKey;
  const content = isWaitingForSwap ? frozenNodeRef.current : children;

  const phaseClass =
    phase === 'exiting'
      ? `cb-motion-exiting-${activeMode}`
      : phase === 'entering'
        ? `cb-motion-enter-${activeMode}`
        : '';

  return (
    <div key={shownKey} className={`cb-motion-stage ${phaseClass} ${className}`}>
      {content}
    </div>
  );
};

export interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  staggerIndex?: number;
}

/**
 * Tactile frosted-glass card with cursor-reactive specular sheen.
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
