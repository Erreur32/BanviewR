import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MqttOptions } from '../../../shared/notifications.ts';
import {
  Button,
  CheckboxField,
  Notice,
  Segmented,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui.tsx';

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
  // Turning TLS on or off moves the port with it, unless it was typed by hand
  const setTls = (tls: boolean) => {
    const usual = value.port === DEFAULT_PORT.plain || value.port === DEFAULT_PORT.tls || value.port === '';
    set({ tls, port: usual ? DEFAULT_PORT[tls ? 'tls' : 'plain'] : value.port });
  };
  return (
    <div className="mb-4 space-y-1">
      <div className="grid grid-cols-[1fr_7rem] gap-2">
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
      <CheckboxField
        label={t('notifications.mqtt.tls')}
        checked={value.tls}
        onChange={(e) => setTls(e.target.checked)}
      />
      <div className="grid grid-cols-2 gap-2 pt-2">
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
    </div>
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
  if (!open) {
    const summary = [
      `QoS ${value.qos}`,
      value.retain && 'retain',
      value.discovery && 'Home Assistant',
      value.clientId && `client ID ${value.clientId}`,
      tls && value.tls !== 'verify' && `TLS ${value.tls}`,
    ].filter(Boolean);
    return (
      <div className="mb-4 flex flex-wrap items-center gap-2 border-border border-t pt-3 text-sm">
        <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
          {t('notifications.mqtt.showOptions')}
        </Button>
        <span className="text-xs text-muted">{summary.join(' · ')}</span>
      </div>
    );
  }
  return (
    <fieldset className="mb-4 space-y-2 border-border border-t pt-3">
      <legend className="text-sm font-medium">{t('notifications.mqtt.options')}</legend>
      <div>
        <p className="mb-1 text-sm">{t('notifications.mqtt.qos')}</p>
        <Segmented
          label={t('notifications.mqtt.qos')}
          value={String(value.qos) as '0' | '1'}
          onChange={(v) => set({ qos: v === '1' ? 1 : 0 })}
          options={[
            { value: '1', label: t('notifications.mqtt.qos1') },
            { value: '0', label: t('notifications.mqtt.qos0') },
          ]}
        />
      </div>
      <CheckboxField
        label={t('notifications.mqtt.retain')}
        checked={value.retain}
        onChange={(e) => set({ retain: e.target.checked })}
      />
      <p className="ml-6 text-xs text-muted">{t('notifications.mqtt.retainHint')}</p>
      <CheckboxField
        label={t('notifications.mqtt.discovery')}
        checked={value.discovery}
        onChange={(e) => set({ discovery: e.target.checked })}
      />
      <p className="ml-6 text-xs text-muted">{t('notifications.mqtt.discoveryHint')}</p>
      <TextField
        label={t('notifications.mqtt.clientId')}
        hint={t('notifications.mqtt.clientIdHint')}
        value={value.clientId}
        onChange={(e) => set({ clientId: e.target.value.trim() })}
        autoComplete="off"
      />
      {tls && (
        <>
          <SelectField
            label={t('notifications.mqtt.tlsCheck')}
            value={value.tls}
            onChange={(e) => set({ tls: e.target.value as MqttOptions['tls'] })}
          >
            <option value="verify">{t('notifications.mqtt.tlsVerify')}</option>
            <option value="ca">{t('notifications.mqtt.tlsCa')}</option>
            <option value="insecure">{t('notifications.mqtt.tlsInsecure')}</option>
          </SelectField>
          {value.tls === 'ca' && (
            <TextAreaField
              label={t('notifications.mqtt.ca')}
              hint={t('notifications.mqtt.caHint')}
              value={value.ca ?? ''}
              rows={6}
              onChange={(e) => set({ ca: e.target.value || null })}
              required
            />
          )}
          {value.tls === 'insecure' && <Notice>{t('notifications.mqtt.insecureWarning')}</Notice>}
        </>
      )}
    </fieldset>
  );
}
