import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MqttOptions } from '../../../shared/notifications.ts';
import { inputClass, Picker } from '../../components/fields.tsx';
import { SettingFields, SettingRow, SettingsCard, SwitchRow } from '../../components/settings.tsx';
import { Button, Notice, Segmented, TextAreaField, TextField } from '../../components/ui.tsx';

// The broker as separate fields; the server stores them as one mqtt(s):// URL
export type MqttBroker = {
  host: string;
  port: string;
  tls: boolean;
  username: string;
  password: string;
  topic: string;
};
export const NEW_BROKER: MqttBroker = {
  host: '',
  port: '1883',
  tls: false,
  username: '',
  password: '',
  topic: 'banviewr/events',
};
const DEFAULT_PORT = { plain: '1883', tls: '8883' };

export function MqttBrokerFields({
  value,
  onChange,
}: Readonly<{ value: MqttBroker; onChange: (v: MqttBroker) => void }>) {
  const { t } = useTranslation();
  const set = (change: Partial<MqttBroker>) => onChange({ ...value, ...change });
  return (
    <>
      <div className="grid grid-cols-[1fr_7rem] gap-3">
        <TextField
          label={t('notifications.mqtt.host')}
          hint={t('notifications.mqtt.hostHint')}
          value={value.host}
          onChange={(e) => set({ host: e.target.value.trim() })}
          autoComplete="off"
          required
        />
        <TextField
          label={t('notifications.mqtt.port')}
          value={value.port}
          inputMode="numeric"
          onChange={(e) => set({ port: e.target.value.replace(/\D/g, '').slice(0, 5) })}
          required
        />
      </div>
      <div className="grid gap-x-3 sm:grid-cols-2">
        <TextField
          label={t('notifications.mqtt.username')}
          value={value.username}
          onChange={(e) => set({ username: e.target.value })}
          autoComplete="off"
        />
        <TextField
          label={t('notifications.mqtt.password')}
          type="password"
          value={value.password}
          onChange={(e) => set({ password: e.target.value })}
          autoComplete="new-password"
          disabled={!value.username}
        />
      </div>
      <TextField
        label={t('notifications.mqtt.topic')}
        hint={t('notifications.mqtt.topicHint')}
        value={value.topic}
        onChange={(e) => set({ topic: e.target.value.trim() })}
        required
      />
    </>
  );
}

// Turning TLS on or off moves the port with it, unless it was typed by hand
export function MqttTlsRow({ value, onChange }: Readonly<{ value: MqttBroker; onChange: (v: MqttBroker) => void }>) {
  const { t } = useTranslation();
  const usual = [DEFAULT_PORT.plain, DEFAULT_PORT.tls, ''].includes(value.port);
  return (
    <SwitchRow
      label={t('notifications.mqtt.tls')}
      hint={t('notifications.mqtt.tlsHint')}
      checked={value.tls}
      onChange={(tls) => {
        const port = DEFAULT_PORT[tls ? 'tls' : 'plain'];
        onChange({ ...value, tls, port: usual ? port : value.port });
      }}
    />
  );
}

// What the URL does not carry: delivery, retain, client id, TLS check, Home Assistant discovery
export function MqttOptionsFields({
  value,
  onChange,
  tls,
}: Readonly<{ value: MqttOptions; onChange: (v: MqttOptions) => void; tls: boolean }>) {
  const { t } = useTranslation();
  const set = (change: Partial<MqttOptions>) => onChange({ ...value, ...change });
  // The defaults suit most brokers: folded behind a button, with what they are now
  const [open, setOpen] = useState(false);
  const clientId = useId();
  const tlsCheck = useId();
  if (!open) {
    const summary = [
      `QoS ${value.qos}`,
      value.retain && 'retain',
      value.discovery && 'Home Assistant',
      value.clientId && `client ID ${value.clientId}`,
      tls && value.tls !== 'verify' && `TLS ${value.tls}`,
    ].filter(Boolean);
    return (
      <SettingsCard title={t('notifications.mqtt.options')}>
        <SettingRow label={t('notifications.mqtt.current')} hint={summary.join(' · ')}>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            {t('common.edit')}
          </Button>
        </SettingRow>
      </SettingsCard>
    );
  }
  return (
    <SettingsCard title={t('notifications.mqtt.options')}>
      <SettingRow label={t('notifications.mqtt.qos')} stacked>
        <Segmented
          label={t('notifications.mqtt.qos')}
          value={String(value.qos) as '0' | '1'}
          onChange={(v) => set({ qos: v === '1' ? 1 : 0 })}
          options={[
            { value: '1', label: t('notifications.mqtt.qos1') },
            { value: '0', label: t('notifications.mqtt.qos0') },
          ]}
        />
      </SettingRow>
      <SwitchRow
        label={t('notifications.mqtt.retain')}
        hint={t('notifications.mqtt.retainHint')}
        checked={value.retain}
        onChange={(retain) => set({ retain })}
      />
      <SwitchRow
        label={t('notifications.mqtt.discovery')}
        hint={t('notifications.mqtt.discoveryHint')}
        checked={value.discovery}
        onChange={(discovery) => set({ discovery })}
      />
      <SettingRow
        label={t('notifications.mqtt.clientId')}
        hint={t('notifications.mqtt.clientIdHint')}
        htmlFor={clientId}
      >
        <input
          id={clientId}
          className={`${inputClass} w-56 max-w-full`}
          value={value.clientId}
          onChange={(e) => set({ clientId: e.target.value.trim() })}
          autoComplete="off"
        />
      </SettingRow>
      {tls && (
        <SettingRow label={t('notifications.mqtt.tlsCheck')} htmlFor={tlsCheck}>
          <Picker id={tlsCheck} value={value.tls} onChange={(e) => set({ tls: e.target.value as MqttOptions['tls'] })}>
            <option value="verify">{t('notifications.mqtt.tlsVerify')}</option>
            <option value="ca">{t('notifications.mqtt.tlsCa')}</option>
            <option value="insecure">{t('notifications.mqtt.tlsInsecure')}</option>
          </Picker>
        </SettingRow>
      )}
      {tls && value.tls === 'ca' && (
        <SettingFields>
          <TextAreaField
            label={t('notifications.mqtt.ca')}
            hint={t('notifications.mqtt.caHint')}
            value={value.ca ?? ''}
            rows={6}
            onChange={(e) => set({ ca: e.target.value || null })}
            required
          />
        </SettingFields>
      )}
      {tls && value.tls === 'insecure' && (
        <div className="px-5 py-4">
          <Notice>{t('notifications.mqtt.insecureWarning')}</Notice>
        </div>
      )}
    </SettingsCard>
  );
}
