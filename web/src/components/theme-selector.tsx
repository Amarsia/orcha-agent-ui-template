import { Laptop, Moon, Sun } from "lucide-react";
import { useTheme } from "./theme-provider";

export function ThemeSelector() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="theme-switcher" aria-label="Color theme">
      {([["light", Sun], ["dark", Moon], ["system", Laptop]] as const).map(([value, Icon]) => (
        <button
          key={value}
          type="button"
          aria-label={`${value} theme`}
          aria-pressed={theme === value}
          onClick={() => setTheme(value)}
        >
          <Icon aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
