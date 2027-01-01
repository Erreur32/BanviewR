import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigFile } from '../../shared/config.ts';
import type { JailCreate } from '../../shared/fail2ban.ts';
import type { HostRow } from '../../shared/hosts.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { type BanRule, BanRuleFields } from '../components/BanRule.tsx';
import { ConfigAccessNotice, useConfigAccess } from '../components/ConfigAccessNotice.tsx';
import { PickMachine } from '../components/Machines.tsx';
import {
  Button,
  ErrorText,
  Intro,
  Modal,
  Segmented,
  SelectField,
  TextAreaField,
  TextField,
} from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { notify } from '../stores/notificationStore.ts';

type Listing = { files: ConfigFile[]; writable: string[] };

// filter.d's filters by name, .conf and .local together
export const filterNames = (files: ConfigFile[]) =>
  [...new Set(files.filter((f) => f.dir === 'filter.d').map((f) => f.name.replace(/\.(conf|local)$/, '')))].sort(
    (a, b) => (a < b ? -1 : 1),
  );

function NewJailForm({ hostId, onDone }: Readonly<{ hostId: number; onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // The listing needs the config access itself: not asked while the instance already says no
  const ready = useConfigAccess(hostId, { purpose: 'create' }).blocked.length === 0;
  const listing = useQuery({
    queryKey: ['hosts', hostId, 'config', 'files'],
    queryFn: () => api.get<Listing>(`/hosts/${hostId}/config/files`),
    enabled: ready,
  });
  const access = useConfigAccess(hostId, { purpose: 'create', writable: listing.data?.writable });
  const blocked = access.blocked.length > 0;
  // filter.d read-only: only a filter already there
  const newFilterAllowed = !access.warnings.includes('filterDirReadOnly');
  const filters = filterNames(listing.data?.files ?? []);
  const [name, setName] = useState('');
  const [source, setSource] = useState<'existing' | 'new'>('existing');
  const [filter, setFilter] = useState('');
  const [failregex, setFailregex] = useState('');
  const [logpath, setLogpath] = useState('');
  const [port, setPort] = useState('');
  const [rule, setRule] = useState<BanRule>({ maxretry: '5', findtime: 600, bantime: 3600 });
  const chosen = filter || filters[0] || '';
  const existingFilter = source === 'existing' || !newFilterAllowed;

  const create = useMutation({
    mutationFn: () => {
      const body: JailCreate = {
        name: name.trim(),
        ...(existingFilter ? { filter: chosen } : { failregex }),
        logpath: logpath.trim(),
        ...(port.trim() && { port: port.trim() }),
        maxretry: Number(rule.maxretry),
        findtime: rule.findtime,
        bantime: rule.bantime,
      };
      return api.post(`/hosts/${hostId}/jails`, body);
    },
    onSuccess: () => {
      notify('success', t('newJail.created', { name: name.trim() }));
      queryClient.invalidateQueries({ queryKey: ['hosts', hostId] });
      onDone();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit}>
      <Intro className="mb-4">{t('newJail.intro')}</Intro>
      {(listing.data || blocked) && (
        <div className="mb-4">
          <ConfigAccessNotice access={access} purpose="create" />
        </div>
      )}
      <ErrorText>
        {(create.error && errorText(t, create.error)) || (listing.error && errorText(t, listing.error))}
      </ErrorText>
      <fieldset disabled={blocked} className="disabled:opacity-60">
        <TextField
          label={t('newJail.name')}
          hint={t('newJail.nameHint')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          pattern="[A-Za-z0-9][\w.\-]{0,40}"
          required
          autoFocus
        />
        {newFilterAllowed && (
          <div className="mb-4">
            <Segmented
              label={t('newJail.filter')}
              options={[
                { value: 'existing', label: t('newJail.existing') },
                { value: 'new', label: t('newJail.newFilter') },
              ]}
              value={source}
              onChange={setSource}
            />
          </div>
        )}
        {existingFilter ? (
          <SelectField label={t('newJail.filterName')} value={chosen} onChange={(e) => setFilter(e.target.value)}>
            {filters.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </SelectField>
        ) : (
          <TextAreaField
            label="failregex"
            hint={t('newJail.failregexHint')}
            value={failregex}
            onChange={(e) => setFailregex(e.target.value)}
            rows={4}
            className="font-mono"
            required
          />
        )}
        <TextField
          label="logpath"
          hint={t('newJail.logpathHint')}
          value={logpath}
          onChange={(e) => setLogpath(e.target.value)}
          placeholder="/var/log/app/access.log"
          required
        />
        <TextField
          label="port"
          hint={t('newJail.portHint')}
          value={port}
          onChange={(e) => setPort(e.target.value)}
          placeholder="http,https"
        />
        <div className="mb-3">
          <BanRuleFields value={rule} onChange={setRule} />
        </div>
        <p className="mb-3 text-xs text-muted">{t('newJail.after')}</p>
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" disabled={blocked || !listing.data || create.isPending || (existingFilter && !chosen)}>
          {create.isPending ? t('newJail.creating') : t('newJail.create')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

// Admins, outside read-only mode. On an instance that cannot take a new jail (agent without
// AGENT_WRITE or AGENT_CONFIG=true, jail.d read-only) the window says why instead of the button hiding.
export function NewJailButton({ hosts }: Readonly<{ hosts: HostRow[] }>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const isAdmin = useCanChangeFail2ban('admin');
  if (!isAdmin) return null;
  return (
    <>
      <Button size="icon" onClick={() => setOpen(true)}>
        {`+ ${t('newJail.button')}`}
      </Button>
      <Modal open={open} title={t('newJail.title')} onClose={() => setOpen(false)}>
        <PickMachine hosts={hosts}>
          {(hostId) => <NewJailForm key={hostId} hostId={hostId} onDone={() => setOpen(false)} />}
        </PickMachine>
      </Modal>
    </>
  );
}
