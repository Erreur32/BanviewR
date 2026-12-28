import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CLOUDFLARE_METHODS,
  type CloudflareMethod,
  type CloudflareRow,
  type CloudflareSources,
} from '../../../shared/cloudflare.ts';
import { api } from '../../api.ts';
import { CloudflareGuide, type GuideAt } from '../../components/CloudflareGuide.tsx';
import { ChoiceTiles } from '../../components/fields.tsx';
import { NavIcon } from '../../components/NavIcon.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { SettingFields, SettingRow, SettingsCard } from '../../components/settings.tsx';
import { Button, ErrorText, Intro, Modal, PageTitle, Segmented, TextField } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';
import { SiteChecksCard } from '../SiteChecks.tsx';
import { FORM_GRID, SourcesField } from './CloudflareSources.tsx';
import { cloudflareKey, TargetCard } from './CloudflareTarget.tsx';

function CreateForm({ onDone, onGuide }: Readonly<{ onDone: () => void; onGuide: (at: GuideAt) => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('Cloudflare');
  const [method, setMethod] = useState<CloudflareMethod>('list');
  const [scope, setScope] = useState<'account' | 'zone'>('account');
  const [scopeId, setScopeId] = useState('');
  const [token, setToken] = useState('');
  const [listName, setListName] = useState('banviewr');
  const [sources, setSources] = useState<CloudflareSources>([]);
  const where = method === 'list' ? 'account' : scope;
  const tokenKind = method === 'list' ? 'list' : where;
  const create = useMutation({
    mutationFn: () => api.post('/cloudflare', { name, method, scope: where, scopeId, token, listName, sources }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: cloudflareKey });
      notify('success', t('cloudflare.created', { name }));
      onDone();
    },
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <div className={FORM_GRID}>
        <div className="space-y-5">
          <ChoiceTiles
            legend={t('cloudflare.method')}
            className="sm:grid-cols-2"
            value={method}
            onChange={setMethod}
            options={CLOUDFLARE_METHODS.map((m) => ({
              value: m,
              label: t(`cloudflare.methods.${m}`),
              hint: t(`cloudflare.methodHint.${m}`),
            }))}
          />
          <SettingsCard title={t('cloudflare.connection')}>
            {method === 'rules' && (
              <SettingRow label={t('cloudflare.scope')}>
                <Segmented
                  label={t('cloudflare.scope')}
                  value={scope}
                  onChange={setScope}
                  options={[
                    { value: 'account', label: t('cloudflare.scopes.account') },
                    { value: 'zone', label: t('cloudflare.scopes.zone') },
                  ]}
                />
              </SettingRow>
            )}
            <SettingFields>
              <TextField
                label={t('cloudflare.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="max-w-72"
                maxLength={64}
                required
              />
              <TextField
                label={t(`cloudflare.scopeId.${where}`)}
                hint={t(`cloudflare.scopeIdHint.${where}`)}
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value.trim())}
                className="max-w-96 font-mono"
                autoComplete="off"
                spellCheck={false}
                required
              />
              <TextField
                label={t('cloudflare.token')}
                hint={t(`cloudflare.tokenHint.${tokenKind}`)}
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="new-password"
                required
              />
              <p className="-mt-2 mb-4">
                <button
                  type="button"
                  className="text-accent text-sm hover:underline"
                  onClick={() => onGuide({ step: 'token', kind: tokenKind, listName })}
                >
                  {t('cloudflare.tokenHelp')}
                </button>
              </p>
              {method === 'list' && (
                <TextField
                  label={t('cloudflare.listName')}
                  hint={t('cloudflare.listNameHint')}
                  value={listName}
                  onChange={(e) => setListName(e.target.value)}
                  className="max-w-72 font-mono"
                  pattern="[a-z0-9_]{1,50}"
                  required
                />
              )}
            </SettingFields>
          </SettingsCard>
        </div>
        <SourcesField value={sources} onChange={setSources} />
      </div>
      <Intro>{t('cloudflare.privacy')}</Intro>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {t('cloudflare.create')}
        </Button>
      </div>
    </form>
  );
}

export function CloudflarePage() {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [guide, setGuide] = useState<GuideAt | null>(null);
  const openGuide = () => setGuide({ step: 'before', kind: 'list', listName: 'banviewr' });
  const list = useQuery({
    queryKey: cloudflareKey,
    queryFn: () => api.get<{ targets: CloudflareRow[] }>('/cloudflare'),
    // One round a minute on the server
    refetchInterval: 30_000,
  });
  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle icon="cloud">Cloudflare</PageTitle>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={openGuide}>
            {t('cloudflare.guide.button')}
          </Button>
          <Button variant={list.data?.targets.length ? 'secondary' : 'primary'} onClick={() => setCreating(true)}>
            {t('cloudflare.add')}
          </Button>
        </div>
      </div>
      <QueryStatus query={list} />
      {list.data?.targets.length === 0 && (
        <section className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border bg-bg1 px-6 py-8 text-center">
          <NavIcon name="cloud" size={32} className="text-accent" />
          <h2 className="text-base font-semibold">{t('cloudflare.emptyTitle')}</h2>
          <Intro>{t('cloudflare.intro')}</Intro>
          <Intro>{t('cloudflare.empty')}</Intro>
          <Intro>{t('cloudflare.privacy')}</Intro>
        </section>
      )}
      {list.data?.targets.map((target) => (
        <TargetCard key={target.id} target={target} onGuide={setGuide} />
      ))}
      <SiteChecksCard />
      <Modal open={creating} title={t('cloudflare.add')} size="full" onClose={() => setCreating(false)}>
        <CreateForm onDone={() => setCreating(false)} onGuide={setGuide} />
      </Modal>
      {/* Last: opened from the form, it comes on top of it */}
      <CloudflareGuide at={guide} onClose={() => setGuide(null)} />
    </div>
  );
}
