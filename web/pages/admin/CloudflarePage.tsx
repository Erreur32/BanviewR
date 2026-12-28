import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CloudflareMethod, CloudflareRow, CloudflareSources } from '../../../shared/cloudflare.ts';
import { api } from '../../api.ts';
import { CloudflareGuide, type GuideAt } from '../../components/CloudflareGuide.tsx';
import { NavIcon } from '../../components/NavIcon.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { Button, ErrorText, Intro, Modal, PageTitle, SelectField, TextField } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';
import { SiteChecksCard } from '../SiteChecks.tsx';
import { SourcesField } from './CloudflareSources.tsx';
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
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <TextField label={t('cloudflare.name')} value={name} onChange={(e) => setName(e.target.value)} required />
      <SelectField
        label={t('cloudflare.method')}
        hint={t(`cloudflare.methodHint.${method}`)}
        value={method}
        onChange={(e) => setMethod(e.target.value as CloudflareMethod)}
      >
        <option value="list">{t('cloudflare.methods.list')}</option>
        <option value="rules">{t('cloudflare.methods.rules')}</option>
      </SelectField>
      {method === 'rules' && (
        <SelectField
          label={t('cloudflare.scope')}
          value={scope}
          onChange={(e) => setScope(e.target.value as 'account' | 'zone')}
        >
          <option value="account">{t('cloudflare.scopes.account')}</option>
          <option value="zone">{t('cloudflare.scopes.zone')}</option>
        </SelectField>
      )}
      <TextField
        label={t(`cloudflare.scopeId.${where}`)}
        hint={t(`cloudflare.scopeIdHint.${where}`)}
        value={scopeId}
        onChange={(e) => setScopeId(e.target.value)}
        autoComplete="off"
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
          className="text-sm text-accent hover:underline"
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
          pattern="[a-z0-9_]{1,50}"
          required
        />
      )}
      <SourcesField value={sources} onChange={setSources} />
      <Intro className="mb-4">{t('cloudflare.privacy')}</Intro>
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
      <Modal open={creating} title={t('cloudflare.add')} size="xl" onClose={() => setCreating(false)}>
        <CreateForm onDone={() => setCreating(false)} onGuide={setGuide} />
      </Modal>
      {/* Last: opened from the form, it comes on top of it */}
      <CloudflareGuide at={guide} onClose={() => setGuide(null)} />
    </div>
  );
}
