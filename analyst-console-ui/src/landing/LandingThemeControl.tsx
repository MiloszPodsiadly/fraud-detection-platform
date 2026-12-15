import { useId } from "react";
import { useThemePreference } from "../design-system/theme.js";

const options = [
  { value: "light", label: "Light", icon: <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
  </> },
  { value: "dark", label: "Dark", icon: <path d="M20.7 14.2A9 9 0 0 1 9.8 3.3a9 9 0 1 0 10.9 10.9Z" /> },
  { value: "system", label: "System", icon: <>
    <rect x="2.5" y="4" width="19" height="13" rx="2" />
    <path d="M12 17v3m-4 0h8" />
  </> }
] as const;

export function LandingThemeControl() {
  const { preference, setPreference } = useThemePreference();
  const name = useId();

  return (
    <div className="publicLandingThemeControl" role="radiogroup" aria-label="Color theme">
      {options.map(({ value, label, icon }) => (
        <label key={value} title={label}>
          <input type="radio" name={name} value={value} aria-label={label}
            checked={preference === value} onChange={() => setPreference(value)} />
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            {icon}
          </svg>
        </label>
      ))}
    </div>
  );
}
