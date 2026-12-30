import React, { useCallback, useEffect, useRef, useState } from 'react';

export type MotionMode = 'fade' | 'zoom' | 'forward' | 'backward';

export interface AnimatedSwitchProps {
  viewKey: string | number;
  mode?: MotionMode;
  className?: string;
  children: React.ReactNode;
}

const EXIT_MS_BY_MODE: Record<MotionMode, number> = {
  fade: 280,
  zoom: 300,
  forward: 220,
  backward: 220,
};

const ENTER_MS_BY_MODE: Record<MotionMode, number> = {
  fade: 480,
  zoom: 520,
  forward: 400,
  backward: 400,
};

const EXIT_CLASS: Record<MotionMode, string> = {
  fade: 'cb-motion-exiting-fade',
  zoom: 'cb-motion-exiting-zoom',
  forward: 'cb-motion-exiting-forward',
  backward: 'cb-motion-exiting-backward',
};

const ENTER_CLASS: Record<MotionMode, string> = {
  fade: 'cb-motion-enter-fade',
  zoom: 'cb-motion-enter-zoom',
  forward: 'cb-motion-enter-forward',
  backward: 'cb-motion-enter-backward',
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
  const targetKeyRef = useRef(viewKey);
  const phaseRef = useRef<'idle' | 'exiting' | 'entering'>('idle');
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

  const clearTimers = useCallback(() => {
    if (exitTimerRef.current !== undefined) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = undefined;
    }
    if (enterTimerRef.current !== undefined) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = undefined;
    }
  }, []);

  const finishEnter = useCallback(() => {
    if (enterTimerRef.current !== undefined) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = undefined;
    }
    if (phaseRef.current !== 'entering') return;
    phaseRef.current = 'idle';
    setPhase('idle');
  }, []);

  const finishExit = useCallback(() => {
    if (exitTimerRef.current !== undefined) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = undefined;
    }
    if (phaseRef.current !== 'exiting') return;

    const nextKey = targetKeyRef.current;
    const enterMs = ENTER_MS_BY_MODE[modeRef.current];
    shownKeyRef.current = nextKey;
    phaseRef.current = 'entering';
    setShownKey(nextKey);
    setPhase('entering');

    if (enterTimerRef.current !== undefined) {
      window.clearTimeout(enterTimerRef.current);
    }
    enterTimerRef.current = window.setTimeout(finishEnter, enterMs + 120);
  }, [finishEnter]);

  useEffect(() => {
    return clearTimers;
  }, [clearTimers]);

  useEffect(() => {
    targetKeyRef.current = viewKey;
    if (viewKey === shownKeyRef.current) {
      if (phaseRef.current === 'exiting') {
        clearTimers();
        const enterMs = ENTER_MS_BY_MODE[modeRef.current];
        phaseRef.current = 'entering';
        setPhase('entering');
        enterTimerRef.current = window.setTimeout(finishEnter, enterMs + 120);
      }
      return;
    }

    clearTimers();
    const nextMode = modeRef.current;
    const exitMs = EXIT_MS_BY_MODE[nextMode];

    setActiveMode(nextMode);
    phaseRef.current = 'exiting';
    setPhase('exiting');

    exitTimerRef.current = window.setTimeout(finishExit, exitMs + 100);
  }, [viewKey, clearTimers, finishExit, finishEnter]);

  const handleAnimationEnd = useCallback(
    (e: React.AnimationEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (phaseRef.current === 'exiting') {
        finishExit();
      } else if (phaseRef.current === 'entering') {
        finishEnter();
      }
    },
    [finishExit, finishEnter],
  );

  const isWaitingForSwap = viewKey !== shownKey;
  const content = isWaitingForSwap ? frozenNodeRef.current : children;

  const phaseClass =
    phase === 'exiting'
      ? EXIT_CLASS[activeMode]
      : phase === 'entering'
        ? ENTER_CLASS[activeMode]
        : '';

  return (
    <div
      key={shownKey}
      onAnimationEnd={handleAnimationEnd}
      className={`cb-motion-stage ${phaseClass} ${className}`}
    >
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
  staggerIndex: _staggerIndex,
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

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={style}
      className={`cb-spotlight ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};
