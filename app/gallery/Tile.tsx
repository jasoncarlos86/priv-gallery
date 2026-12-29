'use client';

import * as Menu from '@radix-ui/react-dropdown-menu';
import { Heart, Play, Music, Layers, Lock, MoreHorizontal, FolderPlus, Images, EyeOff, Flag, Check, Copy } from 'lucide-react';
import Thumb from './Thumb';
import { fmtSize, prettyName, type Item } from './types';
import './tile.css';

export type TileMenu = { onSaveTo?: () => void; onSimilar?: () => void; onHide?: () => void; onReport?: () => void };

export default function Tile({ it, ratio, selecting, selected, fav, isNew, details, saved, onActivate, onFav, onSave, menu, dup, onBroken }: {
  it: Item;
  ratio?: number;
  selecting: boolean;
  selected: boolean;
  fav: boolean;
  isNew: boolean;
  details?: boolean;
  /** Already put on a board during this visit. */
  saved?: boolean;
  onActivate: () => void;
  onFav: () => void;
  /** The picture can't be loaded. */
  onBroken?: (id: string) => void;
  /** One press: onto the board used last. */
  onSave?: () => void;
  menu?: TileMenu;
  /** Inbox: the gallery seems to have this one already. */
  dup?: { exact: boolean; onOpen: () => void };
}) {
  // the aspect ratio is per tile, so it stays inline
  const style = ratio !== undefined ? { aspectRatio: `1 / ${ratio}` } : undefined;
  const title = prettyName(it.name);

  /* locked for this person: heavy blur, a lock in the middle, tap to unlock */
  if (it.locked) {
    return (
      <button type="button" className="cell locked" style={style} onClick={onActivate} aria-label="Locked file. Press to unlock">
        {it.thumb && <img className="t-blur" src={it.thumb} alt="" draggable={false} loading="lazy" />}
        <span className="t-lockover"><span className="ring"><Lock size={24} /></span><b>Locked</b></span>
      </button>
    );
  }

  const hasMenu = !!menu && Object.values(menu).some(Boolean);
  return (
    <div className={`cell${details ? ' with-details' : ''}${selected ? ' sel' : ''}${selecting ? ' picking' : ''}`} style={style}>
      <Thumb it={it} onBroken={onBroken} />
      {/* Inline on purpose: the picture stays pressable even if the stylesheet fails to load. */}
      <button type="button" className="tile-activate" style={{ position: 'absolute', inset: 0, zIndex: 1, width: '100%', height: '100%' }} aria-label={it.reason ? `${title}. ${it.reason}` : title} aria-pressed={selecting ? selected : undefined} onClick={onActivate} />

      <span className="t-marks">
        {!selecting && isNew && <span className="t-mark new">New</span>}
        {it.media === 'video' && <span className="t-mark"><Play size={12} fill="currentColor" /></span>}
        {it.media === 'audio' && <span className="t-mark"><Music size={12} /></span>}
        {!!it.versions && it.versions > 1 && <span className="t-mark"><Layers size={12} /> {it.versions}</span>}
        {selecting && dup && <span className="t-mark dup"><Copy size={12} /> {dup.exact ? 'Exact copy' : 'Duplicate?'}</span>}
        {it.lockMark && (it.hideMark ? <span className="t-mark gold" title="Hidden from others"><EyeOff size={12} /> Hidden</span> : <span className="t-mark gold" title="Locked for others"><Lock size={12} /></span>)}
      </span>

      {!selecting && dup && <button type="button" className="tile-dup" onClick={dup.onOpen}><Copy size={15} /> {dup.exact ? 'Exact copy' : 'Duplicate?'}</button>}
      {!selecting && (
        <>
          {onSave && <button type="button" className={`tile-save${saved ? ' done' : ''}`} onClick={onSave}>{saved ? <><Check size={17} /> Saved</> : 'Save'}</button>}
          <span className="tile-tools">
            <button type="button" className={`tile-ic${fav ? ' on' : ''}`} aria-label={fav ? 'Remove from Favourites' : 'Add to Favourites'} aria-pressed={fav} onClick={onFav}>
              <Heart size={18} strokeWidth={2.3} fill={fav ? 'currentColor' : 'none'} />
            </button>
            {hasMenu && (
              <Menu.Root modal={false}>
                <Menu.Trigger asChild><button type="button" className="tile-ic more" aria-label={`More for ${title}`}><MoreHorizontal size={18} /></button></Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content className="menu" align="end" sideOffset={8} collisionPadding={12}>
                    {menu?.onSaveTo && <Menu.Item className="menu-item" onSelect={menu.onSaveTo}><FolderPlus size={19} /> Choose a board</Menu.Item>}
                    {menu?.onSimilar && <Menu.Item className="menu-item" onSelect={menu.onSimilar}><Images size={19} /> More like this</Menu.Item>}
                    {menu?.onHide && <Menu.Item className="menu-item" onSelect={menu.onHide}><EyeOff size={19} /> Not for me</Menu.Item>}
                    {menu?.onReport && <Menu.Item className="menu-item" onSelect={menu.onReport}><Flag size={19} /> Report a problem</Menu.Item>}
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
            )}
          </span>
        </>
      )}
      {(details || it.reason) && !selecting && (
        <span className="tile-info">
          {details && <strong>{title}</strong>}
          <small>{details ? it.reason || [it.media, fmtSize(it.size)].filter(Boolean).join(' · ') : it.reason}</small>
        </span>
      )}
      {selecting && <span className="check">{selected && <Check size={18} strokeWidth={3} />}</span>}
    </div>
  );
}
