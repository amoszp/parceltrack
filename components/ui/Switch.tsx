'use client';

interface Props {
  checked: boolean;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  onChange: (on: boolean) => void;
}

/** On/off switch: 44 px to the finger, drawn smaller. */
export function Switch({ checked, disabled, labelledBy, describedBy, onChange }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="switch flex-shrink-0"
    >
      <span className="switch-track" aria-hidden><span className="switch-thumb" /></span>
    </button>
  );
}
