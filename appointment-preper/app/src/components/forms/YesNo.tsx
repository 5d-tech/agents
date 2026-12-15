import { ChoiceChips } from "./ChoiceChips";

const OPTIONS = ["Yes", "No", "Not sure"] as const;
export type YesNoValue = (typeof OPTIONS)[number];

export function YesNo({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value?: YesNoValue;
  onChange: (v: YesNoValue) => void;
  hint?: string;
}) {
  return (
    <ChoiceChips
      label={label}
      hint={hint}
      options={OPTIONS}
      value={value}
      onChange={onChange}
    />
  );
}
