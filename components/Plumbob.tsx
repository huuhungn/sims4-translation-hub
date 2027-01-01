import { useId } from 'react';

const TOP = ['50,0 8,70 34,82', '50,0 34,82 66,82', '50,0 66,82 92,70'];
const BOTTOM = ['50,160 8,70 34,82', '50,160 34,82 66,82', '50,160 66,82 92,70'];
const SHADE = ['#0f9d6c', '#22c78e', '#12ab77', '#0b7f58', '#16b985', '#0d8d62'];

/** A gem filled from the bottom up to `percent`. Decoration: the page says the number in text. */
export function Plumbob({ percent, className }: { percent: number; className?: string }) {
  const clipId = useId();
  const filled = Math.min(100, Math.max(0, percent));
  const faces = [...TOP, ...BOTTOM];
  return (
    <svg viewBox="-4 -4 108 168" aria-hidden="true" className={className}>
      <defs>
        <clipPath id={clipId}>
          <rect x="-4" y={160 - filled * 1.6} width="108" height={filled * 1.6 + 4} />
        </clipPath>
      </defs>
      <g className="plumbob-float">
        {faces.map((points) => (
          <polygon key={points} points={points} fill="rgb(var(--sims-plumbob) / 0.12)" stroke="rgb(var(--sims-plumbob) / 0.45)" strokeLinejoin="round" />
        ))}
        <g clipPath={`url(#${clipId})`}>
          {faces.map((points, index) => (
            <g key={points}>
              <polygon points={points} fill={SHADE[index]} stroke={SHADE[index]} strokeWidth="0.6" strokeLinejoin="round" />
              <polygon points={points} fill="#fff" opacity="0" className="plumbob-face" style={{ animationDelay: `${(index % 3) * -2}s` }} />
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}
