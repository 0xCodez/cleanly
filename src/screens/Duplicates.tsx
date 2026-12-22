import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DuplicateGroup, IconName } from '../../shared/types';
import { api } from '../api';
import { Icon } from '../components/Icon';
import { Empty, Progress, ScreenHead } from '../components/ui';
import { formatBytes, formatDate, shortPath, splitBytes, sum } from '../lib/format';
import { useFileIcons } from '../lib/useFileIcons';
import { driveOf, useStore } from '../state';
import { tr } from '../../shared/i18n';
import './files.css';

const PAGE = 30;

const EXT_ICON: [RegExp, IconName][] = [
  [/\.(mp4|mov|mkv|avi|webm|m4v|wmv)$/i, 'video'],
  [/\.(jpe?g|png|gif|heic|webp|tiff?|bmp|raw|cr2|nef|dng)$/i, 'photo'],
  [/\.(mp3|wav|flac|aac|m4a|ogg)$/i, 'music'],
  [/\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/i, 'layers'],
  [/\.(pdf|docx?|xlsx?|pptx?|txt|rtf|odt|pages|key|numbers|csv)$/i, 'doc'],
  [/\.(dmg|iso|img|exe|msi|pkg)$/i, 'down'],
  [/\.(js|ts|py|json|html|css|java|c|cpp|cs|go|rs)$/i, 'code'],
];

const baseName = (p: string) => p.split(/[\\/]/).pop() || p;
const parentDir = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
const iconFor = (name: string): IconName => EXT_ICON.find(([re]) => re.test(name))?.[1] ?? 'file';
const newestPath = (g: DuplicateGroup) => g.files.reduce((a, b) => (b.modified > a.modified ? b : a)).path;
const wasted = (g: DuplicateGroup) => g.size * Math.max(0, g.files.length - 1);

// hashing is slow; keep the result while the app is open
let cache: DuplicateGroup[] | null = null;
let pending: Promise<DuplicateGroup[]> | null = null;

function scan(): Promise<DuplicateGroup[]> {
  pending ??= api.scanDuplicates().then(
    (groups) => {
      cache = groups.filter((g) => g.files.length > 1).sort((a, b) => wasted(b) - wasted(a));
      pending = null;
      return cache;
    },
    (e: unknown) => {
      pending = null;
      throw e;
    },
  );
  return pending;
}

export default function Duplicates() {
  const { progress, system, disks, settings, toast, refreshDisk } = useStore();
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(cache);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const [confirming, setConfirming] = useState(false);
  const [trashing, setTrashing] = useState(false);

  const home = system?.homeDir;
  const prog = progress?.task === 'dupes' ? progress : null;

  const load = useCallback(
    async (force = false) => {
      if (!force && cache) {
        setGroups(cache);
        return;
      }
      if (force) cache = null;
      setLoading(true);
      setFailed(false);
      try {
        const next = await scan();
        setGroups(next);
        setKeep({});
        setSkip(new Set());
        setLimit(PAGE);
      } catch (e) {
        setFailed(true);
        toast(e instanceof Error ? e.message : tr('Could not compare files'), 'err');
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const keeperOf = useCallback((g: DuplicateGroup) => keep[g.hash] ?? newestPath(g), [keep]);

  const toTrash = useMemo(
    () => (groups ?? []).filter((g) => !skip.has(g.hash)).flatMap((g) => g.files.filter((f) => f.path !== keeperOf(g)).map((f) => ({ path: f.path, size: g.size }))),
    [groups, skip, keeperOf],
  );
  const trashSize = sum(toTrash.map((f) => f.size));
  const totalWasted = sum((groups ?? []).map(wasted));

  const toggleGroup = (hash: string) =>
    setSkip((s) => {
      const n = new Set(s);
      if (n.has(hash)) n.delete(hash);
      else n.add(hash);
      return n;
    });

  const reveal = (path: string) => {
    api.revealPath(path).catch((e: unknown) => toast(e instanceof Error ? e.message : tr('Could not show that file'), 'err'));
  };

  const trash = async () => {
    setConfirming(false);
    setTrashing(true);
    const paths = toTrash.map((f) => f.path);
    try {
      const result = await api.trashPaths(paths);
      const moved = result.removed;
      const note = result.failed > 0 ? tr(' · {failed} could not be moved', { failed: result.failed }) : '';
      toast(tr('Moved {count} {count|copy|copies} ({size}) to Trash', { count: moved, size: formatBytes(result.freed) }) + note, result.failed && !moved ? 'err' : 'ok');
      if (result.failed > 0) {
        await load(true);
      } else {
        const gone = new Set(paths);
        const next = (groups ?? [])
          .map((g) => ({ ...g, files: g.files.filter((f) => !gone.has(f.path)) }))
          .filter((g) => g.files.length > 1);
        cache = next;
        setGroups(next);
      }
      void refreshDisk();
    } catch (e) {
      toast(e instanceof Error ? e.message : tr('Could not move copies to Trash'), 'err');
    } finally {
      setTrashing(false);
    }
  };

  const icons = useFileIcons((groups ?? []).slice(0, limit).map((g) => g.files[0]?.path));

  const total = splitBytes(totalWasted);
  const sel = splitBytes(trashSize);
  const n = toTrash.length;

  return (
    <div className="screen">
      <ScreenHead title={tr('Duplicates')} sub={tr('Identical files, matched by content, not by name. We keep the newest copy and move the rest to the Trash.')}>
        {groups && groups.length > 0 && (
          <div className="fx-stat">
            <span>{tr('Wasted')}</span>
            <div className="fx-big">
              {total.value}
              <small>{total.unit}</small>
            </div>
          </div>
        )}
        <button type="button" className="btn small" onClick={() => void load(true)} disabled={loading || trashing}>
          {loading ? <span className="spinner" /> : <Icon name="scan" />}
          {loading ? tr('Comparing') : tr('Rescan')}
        </button>
      </ScreenHead>

      {!groups && (
        <section className="card-w rise">
          {failed ? (
            <Empty icon="warning" title={tr("Comparison didn't finish")} text={tr('Something got in the way. Give it another try.')}>
              <button type="button" className="btn primary" onClick={() => void load(true)}>
                {tr('Try again')}
              </button>
            </Empty>
          ) : (
            <div className="fx-wait">
              <span className="orb">
                <Icon name="dupes" />
              </span>
              <h3>{tr('Comparing your files')}</h3>
              <p>{prog?.phase ? tr('{phase}. ##sentence', { phase: prog.phase }) : ''}{tr('We check contents byte by byte, so this can take a minute or two. Feel free to look around meanwhile.')}</p>
              <Progress value={prog && prog.total > 0 ? prog.done / prog.total : undefined} />
              {prog?.current && <div className="cur">{shortPath(prog.current, home)}</div>}
            </div>
          )}
        </section>
      )}

      {groups && groups.length === 0 && (
        <section className="card-w rise">
          <Empty icon="check" title={tr('No duplicates')} text={tr('Every file here is one of a kind. Nice and tidy.')} />
        </section>
      )}

      {groups && groups.length > 0 && (
        <>
          {loading && (
            <section className="card-w">
              <div className="fx-strip">
                <span className="spinner" />
                <span>{prog?.phase ?? tr('Comparing again')}</span>
                <Progress value={prog && prog.total > 0 ? prog.done / prog.total : undefined} />
              </div>
            </section>
          )}
          <div className="fx-groups">
            {groups.slice(0, limit).map((g, i) => {
              const name = baseName(g.files[0].path);
              const keeper = keeperOf(g);
              const newest = newestPath(g);
              const off = skip.has(g.hash);
              return (
                <section key={g.hash} className={`card-w fx-group rise${off ? ' skip' : ''}`} style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}>
                  <div className="fx-group-head">
                    <input
                      type="checkbox"
                      className="check"
                      checked={!off}
                      disabled={trashing}
                      onChange={() => toggleGroup(g.hash)}
                      aria-label={tr('Include {name}', { name })}
                    />
                    {icons[g.files[0].path] ? (
                      <span className="chip-ico real">
                        <img src={icons[g.files[0].path]} alt="" draggable={false} />
                      </span>
                    ) : (
                      <span className="chip-ico">
                        <Icon name={iconFor(name)} />
                      </span>
                    )}
                    <div className="grow">
                      <div className="title" title={name}>
                        {name}
                      </div>
                      <div className="sub">
                        {tr('{count} copies · {size} each', { count: g.files.length, size: formatBytes(g.size) })}
                      </div>
                    </div>
                    <div className="fx-wasted">
                      <b>{formatBytes(wasted(g))}</b>
                      <span>{tr('wasted')}</span>
                    </div>
                  </div>
                  <div className="list fx-copies" role="radiogroup" aria-label={tr('Copy of {name} to keep', { name })}>
                    {g.files.map((f) => {
                      const kept = f.path === keeper;
                      const drive = driveOf(f.path, home, disks);
                      return (
                        <label key={f.path} className={`row${kept ? ' keep' : ''}`}>
                          <input
                            type="radio"
                            className="fx-radio"
                            name={`keep-${g.hash}`}
                            checked={kept}
                            disabled={trashing}
                            onChange={() => setKeep((k) => ({ ...k, [g.hash]: f.path }))}
                            aria-label={tr('Keep this one')}
                          />
                          <div className="grow">
                            <div className="title" title={f.path}>
                              {drive ? (
                                <>
                                  <span className="fx-drive">{drive.name}</span>
                                  {drive.dir}
                                </>
                              ) : (
                                shortPath(parentDir(f.path), home)
                              )}
                            </div>
                            <div className="sub">
                              {tr('Modified {date}', { date: formatDate(f.modified) })}
                              {f.path === newest && tr(' · newest')}
                            </div>
                          </div>
                          <span className={`fx-fate ${kept ? 'keep' : 'trash'}`}>{kept ? tr('Keep') : off ? tr('Leave') : tr('To Trash')}</span>
                          <button
                            type="button"
                            className="icon-btn"
                            title={tr('Show in folder')}
                            aria-label={tr('Show in folder')}
                            onClick={(e) => {
                              e.preventDefault();
                              reveal(f.path);
                            }}
                          >
                            <Icon name="reveal" />
                          </button>
                        </label>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            {groups.length > limit && (
              <button type="button" className="btn fx-more" onClick={() => setLimit((l) => l + PAGE)}>
                {tr('Show {count} more of {count2}', { count: Math.min(PAGE, groups.length - limit), count2: groups.length - limit })}
              </button>
            )}
          </div>

          {n > 0 &&
            (confirming ? (
              <div className="fx-dock" role="alertdialog" aria-label={tr('Confirm move to Trash')}>
                <span className="chip-ico">
                  <Icon name="trash" />
                </span>
                <div className="grow">
                  <div className="fx-dock-q">
                    {tr('Move {count} {count|copy|copies} ({size}) to Trash?', { count: n, size: formatBytes(trashSize) })}
                  </div>
                  <div className="fx-dock-note">{tr('One copy of each file stays where it is. You can restore the rest from the Trash.')}</div>
                </div>
                <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>
                  {tr('Cancel')}
                </button>
                <button type="button" className="btn primary" onClick={() => void trash()} autoFocus>
                  {tr('Move to Trash')}
                </button>
              </div>
            ) : (
              <div className="fx-dock">
                <div className="grow">
                  <div className="fx-dock-num">
                    {sel.value}
                    <small>{tr('{unit} selected', { unit: sel.unit })}</small>
                  </div>
                  <div className="fx-dock-sub">
                    {tr('{count} of {count2} groups · keeping one copy of each', { count: groups.length - skip.size, count2: groups.length })}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn primary"
                  disabled={trashing || loading}
                  onClick={() => (settings?.confirmBeforeClean === false ? void trash() : setConfirming(true))}
                >
                  {trashing ? <span className="spinner" /> : <Icon name="trash" />}
                  {trashing ? tr('Moving') : tr('Move {count} {count|copy|copies} to Trash', { count: n })}
                </button>
              </div>
            ))}
        </>
      )}
    </div>
  );
}
