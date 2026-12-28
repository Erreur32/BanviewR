import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DurationField } from './DurationField.tsx';
import { inputClass } from './fields.tsx';
import { SettingName, SettingRow, SettingsCard } from './settings.tsx';

// maxretry as typed: empty while it is being changed
export type BanRule = { maxretry: string; findtime: number; bantime: number };

// When a jail bans, in the order it happens: so many failures, within so long, banned for so long
export function BanRuleFields({
  value,
  onChange,
  disabled = false,
}: Readonly<{ value: BanRule; onChange: (value: BanRule) => void; disabled?: boolean }>) {
  const { t } = useTranslation();
  const id = useId();
  const set = (change: Partial<BanRule>) => onChange({ ...value, ...change });
  return (
    <SettingsCard>
      <SettingRow
        label={<SettingName label={t('jail.maxretry')} name="maxretry" />}
        hint={t('jail.maxretryHint')}
        htmlFor={id}
      >
        <input
          id={id}
          type="number"
          min={1}
          max={1000}
          className={`${inputClass} w-24`}
          value={value.maxretry}
          onChange={(e) => set({ maxretry: e.target.value })}
          disabled={disabled}
        />
      </SettingRow>
      <DurationField
        label={t('jail.findtime')}
        name="findtime"
        hint={t('jail.findtimeHint')}
        value={value.findtime}
        onChange={(findtime) => set({ findtime })}
        disabled={disabled}
      />
      <DurationField
        label={t('jail.bantime')}
        name="bantime"
        hint={t('jail.bantimeHint')}
        value={value.bantime}
        onChange={(bantime) => set({ bantime })}
        permanent
        disabled={disabled}
      />
    </SettingsCard>
  );
}
