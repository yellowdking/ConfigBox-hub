import React from 'react';

/**
 * Subtle GPU-composited living atmospheric backdrop:
 * - Organic slow-drifting architectural light orbs (monopo-inspired)
 * - Dual-depth delicate starlight dust (non-intrusive, parallax drift)
 * - Fine physical matte paper/film grain
 */
export const AmbientCanvas: React.FC = () => (
  <div
    aria-hidden="true"
    className="cb-ambient-canvas pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
  >
    <div className="cb-orb cb-orb-a" />
    <div className="cb-orb cb-orb-b" />
    <div className="cb-orb cb-orb-c" />
    <div className="cb-stars-far" />
    <div className="cb-stars-near" />
    <div className="cb-grain" />
  </div>
);
