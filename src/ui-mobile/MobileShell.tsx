/**
 * Mobile-only chrome layered over the shared app-core UI (spec 07): bottom
 * navigation (capture is the hero action), an iOS-style action sheet that
 * reuses the shared command registry, drawer behavior for the sidebar, and a
 * "mobilizer" that turns the desktop two-pane Settings dialog into a paged
 * full-screen flow. Rendered into its own React root so app-core stays
 * untouched; state is driven through the shared Zustand store.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { Keyboard } from '@capacitor/keyboard'
import { Capacitor } from '@capacitor/core'
import { getShellSnapshot, useShellSnapshot, subscribeShell, getAdjacentNotePath,
  getTagPresenceSnapshot, subscribeTagPresence } from '@zennotes/app-core/shell'
import { getBrowseSnapshot, useBrowseSnapshot, requestCreateBrowseFolder, requestDeleteBrowseDirectory } from '@zennotes/app-core/browse'
import { getWorkspaceSnapshot, useWorkspaceSnapshot, subscribeWorkspace, readPersistedHomeState,
  configureWorkspacePresentation, pickLocalVault, openLocalVault, connectRemoteProfile, refreshRemoteProfiles } from '@zennotes/app-core/workspace'
import { getSettingsSnapshot, useSettingsSnapshot, subscribeSettings, setSettingsVisible, setEditorFontSize,
  showSettingsPage } from '@zennotes/app-core/settings'
import { DateCalendar } from '@zennotes/app-core/calendar'
import { CLOSE_CALENDAR_SHEET_EVENT, SHOW_CALENDAR_EVENT, requestCalendar, type CalendarRequest } from './calendar-request'
import { useEditorPresentation, setEditorMode, hasEditorSelection, runEditorCommand } from '@zennotes/app-core/editor'
import { getTasksSnapshot, moveTaskToColumn, type KanbanGroupBy } from '@zennotes/app-core/tasks'
import { runAppCommand, showCommandPalette, showSearch, showTemplates, showOutline } from '@zennotes/app-core/commands'
import { openAppPage, openNote, openWikilink, openTodayDailyNote } from '@zennotes/app-core/navigation'
import { requestTrashNote } from '@zennotes/app-core/notes'
import { getGesturePrefs, setGesturePrefs, type GesturePrefs, type PullAction, type SwipeAction } from './gestures'
import { MobileEditorToolbar } from './EditorToolbar'
import { captureMobileWorkspace, reportActionError } from './workspace-context'
import { MobileDrawer } from './MobileDrawer'
import { isDrawerOpen, setDrawerOpen, useDrawerOpen } from './drawer-state'
import { goHome } from './nav'
import { createRestoreLanding, getStartScreen, setStartScreen, type StartScreen } from './start-screen'
import { useYouTubeLiteEmbeds } from './youtube-embed-shim'
import { useAtlasTouchGestures } from './atlas-touch-shim'
import { VaultsSheet, promptNewVault } from './MobileDrawer'
import {
  activeVaultStateKey,
  currentExternalVaultRoot,
  activeVault,
  isMobileNoteIndexReady,
  listSwitchableVaults,
  type MobileVaultEntry
} from '../bridge/mobile-bridge'
import {
  closeMobileSheet,
  isMobileSheetOpen,
  openMobileSheet,
  useMobileSheet
} from './sheet-state'
import { WELCOME_PENDING_KEY, FAB_HINT_KEY } from './Onboarding'
import { WELCOME_NOTE_PATH } from '@zennotes/portable-vault/welcome-note'
import ensoUrl from '../assets/enso.png'
import { getStoragePref } from '../bridge/icloud'
import { backgroundSyncEnabled, setBackgroundSyncEnabled } from '../bridge/background-sync'
import { getPinnedNotes, loadPins } from './pins'
import { holdLanding, installReadOpenGuard, openToRead } from './read-open'
import { LANDING_HOLD_CAP_MS } from './landing-hold'
import { installPaletteHiddenRowGuard } from './palette-hidden-rows'
import {
  HIDDEN_SECTION_IDS,
  hideSettingsSearchResults,
  hideSettingsSectionRows,
  PHONE_HIDDEN_SECTIONS,
  PHONE_HIDDEN_SUB_TABS,
  syncNoMatchesState,
  TABLET_HIDDEN_SECTIONS,
  TABLET_HIDDEN_SUB_TABS
} from './settings-sections'
import { isSwipeRowGestureActive } from './SwipeRow'
import { installNoteRowGestures, NOTE_ROW_SELECTOR } from './note-row-gestures'
import { NoteActionSheet } from './note-actions'
import { installEditorKeyboardScroll } from './editor-keyboard-scroll'
import { isLinkTap, linkTargetAt, type TouchPoint } from './link-tap'
import { sidebarCommandsSlot } from './sidebar-commands-slot'
import { installEditorNativeTyping } from './editor-native-typing'
import { localIsoDate, weekAnchorIndex, weekStep, type CalendarDay } from './calendar-week'
import { placeVaultSettingsIsland, vaultSettingsAccessForLayout } from './vault-settings-access'
// Phone-only behaviours gate on this. Smallest-side based, so rotating a phone
// into landscape no longer disables the whole mobile shell (Android #12 — the
// same failure existed here: an iPhone in landscape is wider than 768 pt).
// Aliased rather than wrapped so there is exactly one definition to fix.
import {
  deviceNoun,
  isPhoneDevice,
  isPhoneViewport as isPhoneWidth,
  watchPhoneClass,
  getLayoutMode,
  setLayoutMode,
  type LayoutMode
} from '../viewport'

/** Run a command from the shared registry by id (same path the palette uses). */
function runCommand(id: string): void {
  void runAppCommand(id).catch(reportActionError)

}

function Icon({ d, filled }: { d: string; filled?: boolean }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

const ICONS = {
  sidebar: 'M3 5.5h18M3 12h18M3 18.5h12',
  back: 'M14.5 5l-7 7 7 7',
  capture: 'M12 5v14M5 12h14',
  // The drawer's Quick Notes and Tasks faces, so a create reads as its home.
  quick: 'M13 2L4.5 12.5H11L10 22l8.5-10.5H12L13 2',
  oneLine: 'M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M9 12h6',
  task: 'M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11',
  search: 'M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  palette: 'M4 5h16M4 10h16M4 15h10M4 20h6',
  cloud: 'M17.5 19a4.5 4.5 0 001.03-8.88 6 6 0 00-11.77 1.13A3.75 3.75 0 007.25 19h10.25z',
  server:
    'M4 4h16a1 1 0 011 1v4a1 1 0 01-1 1H4a1 1 0 01-1-1V5a1 1 0 011-1zM4 14h16a1 1 0 011 1v4a1 1 0 01-1 1H4a1 1 0 01-1-1v-4a1 1 0 011-1zM7 7h.01M7 17h.01',
  folder: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z',
  calendar:
    'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z',
  note: 'M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9l-6-6zM14 3v6h6',
  template: 'M4 4h16v16H4zM4 9h16M9 9v11',
  database: 'M12 8c4.97 0 9-1.34 9-3s-4.03-3-9-3-9 1.34-9 3 4.03 3 9 3zM3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3',
  folderPlus: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7zM12 11v6M9 14h6',
  tabs: 'M4 6h16M4 6v12h16V6M9 6v12',
  outline: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  rename: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z',
  star: 'M12 3l2.7 6.2 6.8.6-5.1 4.5 1.5 6.7L12 17.5 6.1 21l1.5-6.7L2.5 9.8l6.8-.6z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zM12 15a3 3 0 100-6 3 3 0 000 6z',
  move: 'M5 8V6a2 2 0 012-2h3l2 2h7a2 2 0 012 2v10a2 2 0 01-2 2H7a2 2 0 01-2-2v-4M2 13h9m0 0l-3-3m3 3l-3 3',
  link: 'M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71',
  archive: 'M21 8v13H3V8M1 3h22v5H1zM10 12h4',
  trash: 'M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6',
  settings:
    'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33h0a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51h0a1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v0a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z',
  textSearch: 'M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0zM8 9h5M8 12h3'
}

interface SheetRow {
  id: string
  label: string
  icon: string
  danger?: boolean
}

const RESTORE_ICON = 'M3 9l4-4m-4 4l4 4M3 9h13a5 5 0 015 5v0a5 5 0 01-5 5H9'

function noteRowsFor(folder: string | null, favorite: boolean): SheetRow[] {
  const base: SheetRow[] = [
    { id: 'nav.outline', label: 'Outline', icon: ICONS.outline },
    { id: 'note.rename', label: 'Rename', icon: ICONS.rename },
    { id: 'note.move', label: 'Move to…', icon: ICONS.move },
    { id: 'note.copy-wikilink', label: 'Copy wikilink', icon: ICONS.link }
  ]
  // Favorites are the vault's list (vault.json), the section Home and the
  // desktop sidebar show; the palette command behind this row refuses
  // trashed notes, so the row hides with it. (#810)
  if (folder !== 'trash') {
    base.push({
      id: 'note.favorite',
      label: favorite ? 'Remove from Favorites' : 'Add to Favorites',
      icon: ICONS.star
    })
  }
  if (folder === 'archive') {
    base.push({ id: 'note.unarchive', label: 'Unarchive', icon: RESTORE_ICON })
  } else if (folder === 'trash') {
    base.push({ id: 'note.restore', label: 'Restore', icon: RESTORE_ICON })
  } else {
    base.push({ id: 'note.archive', label: 'Archive', icon: ICONS.archive })
  }
  if (folder !== 'trash') {
    base.push({ id: 'note.trash', label: 'Delete', icon: ICONS.trash, danger: true })
  }
  return base
}

const APP_ROWS: SheetRow[] = [
  // Trimmed for mobile (Adib: "not all is needed"). Removed from here:
  //  - "Open notes" — app-core's buffer/tab switcher; a desktop tabs concept
  //    that dumped raw zen:// buffers, all flagged HIDDEN, on phones.
  //  - "Open folder as vault…" — a rare setup action, and it already lives in
  //    Settings → Vault → Location.
  // "All commands…" was trimmed too, then restored in 1.1 (Adib): it is the
  // only touch path to palette-only features (Assets view, Help, daily
  // rollover, connections/comments panels) and keeps future desktop-parity
  // commands reachable without redesigning this sheet each release.
  { id: 'nav.search-text', label: 'Search in all notes', icon: ICONS.textSearch },
  { id: 'zn.palette', label: 'All commands…', icon: ICONS.palette },
  // One vault entry (1.1): "iCloud Sync" and "Remote Vault" both folded into
  // the Vaults manager — per-vault Move to iCloud and the Remote section.
  { id: 'zn.vaults', label: 'Vaults', icon: ICONS.cloud },
  { id: 'app.settings', label: 'Settings', icon: ICONS.settings }
]

function ActionSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
  const shell = useShellSnapshot()
  const { selectedPath, workspaceMode } = shell
  const hasNote = !!shell.selectedNote
  const noteFolder = shell.selectedNote?.folder ?? null
  const { calendarAvailable } = useSettingsSnapshot()
  const database = getBrowseSnapshot().databases.find(row => row.path === selectedPath)
  const dbFormDir = database?.directory ?? null
  const dbTitle = database?.title ?? null
  const title = shell.selectedNote?.title ?? 'ZenNotes'
  const workspace = useWorkspaceSnapshot()
  const host = useMemo(() => captureMobileWorkspace(), [shell.vault, workspaceMode, workspace.generation, workspace.transitioning])
  const deleteOpenDatabase = (): void => {
    if (!dbFormDir) return
    onClose()
    window.setTimeout(() => {
      void requestDeleteBrowseDirectory(host, dbFormDir).catch(reportActionError)
    }, 30)
  }

  const run = (id: string): void => {
    onClose()
    // Let the sheet unmount before the command opens palettes/prompts, so
    // focus lands in the right place.
    window.setTimeout(() => {
      if (id === 'zn.palette') {
        showCommandPalette()
        return
      }
      if (id === 'zn.vaults') {
        openMobileSheet('vaults')
        return
      }
      if (id === 'zn.pickfolder') {
        void pickLocalVault()
        return
      }
      if (!host.isCurrent()) return
      if (id === 'note.trash') {
        if (selectedPath) void requestTrashNote(host, selectedPath).catch(reportActionError)
        return
      }
      runCommand(id)
    }, 30)
  }

  return (
    <>
      <div className="zn-mobile-sheet-backdrop" onClick={onClose} role="presentation" />
      <div className="zn-mobile-sheet" role="menu" aria-label="Note actions">
        <div className="zn-mobile-sheet-title">{dbTitle ?? title}</div>
        {hasNote && (
          <div className="zn-mobile-seg" role="group" aria-label="View mode">
            <button type="button" onClick={() => run('view.mode.edit')}>
              Edit
            </button>
            <button type="button" onClick={() => run('view.mode.preview')}>
              Read
            </button>
          </div>
        )}
        <div className="zn-mobile-sheet-scroll">
          {hasNote && calendarAvailable && (
            <div className="zn-mobile-sheet-group">
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => {
                  onClose()
                  window.setTimeout(showCalendar, 30)
                }}
              >
                <Icon d={ICONS.calendar} />
                Calendar
              </button>
            </div>
          )}
          {dbFormDir && (
            <div className="zn-mobile-sheet-group">
              <button
                type="button"
                className="zn-mobile-sheet-row zn-danger"
                onClick={deleteOpenDatabase}
              >
                <Icon d={ICONS.trash} />
                Delete
              </button>
            </div>
          )}
          {hasNote && (
            <div className="zn-mobile-sheet-group">
              {noteRowsFor(noteFolder, !!selectedPath && shell.favorites.includes(selectedPath)).map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={`zn-mobile-sheet-row${row.danger ? ' zn-danger' : ''}`}
                  onClick={() => run(row.id)}
                >
                  <Icon d={row.icon} />
                  {row.label}
                </button>
              ))}
            </div>
          )}
          <div className="zn-mobile-sheet-group">
            {APP_ROWS.map((row) => (
              <button
                key={row.id}
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => run(row.id)}
              >
                <Icon d={row.icon} />
                {row.label}
                {row.id === 'zn.vaults' && workspaceMode === 'remote' && (
                  <span className="zn-mobile-sheet-row-detail">Remote</span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

/**
 * The ⊕ create sheet: desktop's create menu (New note / template / database
 * / folder) minus drawing (view-only on phones), with quick capture as the
 * hero first row and New task beside New note (zennotesandroid#101). Daily
 * note rides along when enabled: the home screen's quick-action chips are
 * hidden on phones, so this is its one-tap home.
 *
 * New Kanban (ZenNotes/zennotes#1038) is core's palette command, which puts
 * the board where new databases go: a phone has no sidebar cursor for core
 * to read a folder from. A board for one folder is the drawer's folder sheet
 * (a long-press on the folder), which runs core's createBrowseKanban there,
 * as desktop's folder menu does.
 */
function CreateSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { dailyNotesEnabled: dailyEnabled, oneLineEnabled } = useSettingsSnapshot()
  const run = (fn: () => unknown): void => {
    onClose()
    window.setTimeout(() => void fn(), 30)
  }

  const newFolder = async (): Promise<void> => {
    await requestCreateBrowseFolder(captureMobileWorkspace(), '').catch(reportActionError)
  }

  return (
    <>
      <div className="zn-mobile-sheet-backdrop" onClick={onClose} role="presentation" />
      <div className="zn-mobile-sheet" role="menu" aria-label="Create">
        <div className="zn-mobile-sheet-title">Create</div>
        <div className="zn-mobile-sheet-scroll">
          <div className="zn-mobile-sheet-group">
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('note.new.quick'))}
            >
              <Icon d={ICONS.quick} />
              Quick note
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('note.new.inbox'))}
            >
              <Icon d={ICONS.note} />
              New note
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('task.new'))}
            >
              <Icon d={ICONS.task} />
              New task
            </button>
            {dailyEnabled && (
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => run(() => openTodayDailyNote())}
              >
                <Icon d={ICONS.calendar} />
                Daily note
              </button>
            )}
            {oneLineEnabled && (
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => run(() => openAppPage('one-line'))}
              >
                <Icon d={ICONS.oneLine} />
                New line
              </button>
            )}
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => showTemplates())}
            >
              <Icon d={ICONS.template} />
              New from template
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('database.new'))}
            >
              <Icon d={ICONS.database} />
              New database
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('database.new.kanban'))}
            >
              <Icon d={ICONS.tabs} />
              New Kanban
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => newFolder())}
            >
              <Icon d={ICONS.folderPlus} />
              New folder
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

/**
 * Open the Calendar. A phone has no room beside a note, and Home has no note
 * to sit beside, so there it is a sheet of its own (CalendarSheet). An iPad
 * keeps the desktop's panel beside the open note, which is the only place
 * its ••• row offers it.
 */
function showCalendar(): void {
  if (isPhoneWidth()) requestCalendar()
  else window.dispatchEvent(new Event('zen:toggle-calendar'))
}

/**
 * The Calendar (Discord, 2026-10-26: "I don't see anywhere to bring the
 * calendar up"). The only way in used to be a note's ••• sheet, and only
 * with daily or weekly notes on, so nobody on Home ever met it. This is
 * app-core's date calendar (month grid with writing dots and task marks,
 * the selected day's week of tasks below) as a sheet that needs no open
 * note, opened from the circle's Calendar row and from •••. A tap selects a
 * day and a tap on the selected day opens its daily note or offers to
 * create it (core); once a day or a task opens, the sheet closes so the note
 * is what shows. Done reaches it as a right-hand panel.
 *
 * With daily and weekly notes both off there is nothing for it to open, so
 * the row says how to turn daily notes on instead of disappearing.
 */
function CalendarSheet({
  onClose,
  date,
  focusAdd
}: {
  onClose: () => void
  /** The widget's day; null opens on the calendar's own choice. */
  date: string | null
  focusAdd: boolean
}): React.JSX.Element {
  const { calendarAvailable } = useSettingsSnapshot()
  // Android raises no keyboard for a focus nobody tapped, and the widget's
  // "Add a task" asked for one. Core focuses the field on mount, but a link
  // that just brought the app back can land that focus before the WebView
  // has its window, so it is placed again right before the keyboard.
  useEffect(() => {
    if (!focusAdd || !calendarAvailable || Capacitor.getPlatform() !== 'android') return
    const timer = window.setTimeout(() => {
      document.querySelector<HTMLInputElement>('.zn-calendar-sheet [data-calendar-panel] form input')?.focus()
      void Keyboard.show().catch(() => {})
    }, 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    window.addEventListener('zen:close-right-panel', onClose)
    window.addEventListener(CLOSE_CALENDAR_SHEET_EVENT, onClose)
    return () => {
      window.removeEventListener('zen:close-right-panel', onClose)
      window.removeEventListener(CLOSE_CALENDAR_SHEET_EVENT, onClose)
    }
  }, [onClose])

  if (calendarAvailable) {
    return (
      <div className="zn-calendar-sheet">
        <DateCalendar onOpen={onClose} date={date ?? undefined} focusAdd={focusAdd} />
      </div>
    )
  }
  const turnOn = (): void => {
    onClose()
    window.setTimeout(() => showSettingsPage('periodic-notes'), 30)
  }
  return (
    <>
      <div className="zn-mobile-sheet-backdrop" onClick={onClose} role="presentation" />
      <div className="zn-mobile-sheet" role="dialog" aria-label="Calendar">
        <div className="zn-mobile-sheet-title">Calendar</div>
        <p className="zn-mobile-sheet-note">
          The calendar opens your daily notes: tap a day for its note, with that week's tasks
          below. Daily notes are off in this vault.
        </p>
        <div className="zn-mobile-sheet-group">
          <button type="button" className="zn-mobile-sheet-row" onClick={turnOn}>
            <Icon d={ICONS.settings} />
            Turn on daily notes…
          </button>
        </div>
      </div>
    </>
  )
}

function MobileNav(): React.JSX.Element | null {
  const vault = useShellSnapshot().vault
  const { hasOpenNote, mode } = useEditorPresentation()
  const isPreview = mode === 'preview'
  const shell = useShellSnapshot()
  const openNoteInTrash = shell.notes.some(note => note.path === shell.selectedPath && note.folder === 'trash')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [fabOpen, setFabOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  // Which day the sheet opens on; the key remounts it when a widget link
  // asks for another day while it is already up.
  const [calendarAt, setCalendarAt] = useState({ date: null as string | null, add: false, key: 0 })
  const closeCalendar = useCallback(() => setCalendarOpen(false), [])
  // First-run coach mark: the unlabeled ensō reads as a loading spinner to
  // new users (real-user tested). Set by onboarding, cleared on first tap.
  const [fabHint, setFabHint] = useState(
    () => localStorage.getItem(FAB_HINT_KEY) === 'pending'
  )

  // The pull-down quick action (usePullDownAction) can be set to "New
  // note"; the sheet is this component's, so it is summoned by event. So is
  // the Calendar, which the ••• sheet opens too.
  useEffect(() => {
    const onCreate = (): void => setCreateOpen(true)
    const onCalendar = (e: Event): void => {
      const request = (e as CustomEvent<CalendarRequest | undefined>).detail
      // A tablet keeps the panel beside the open note and has no sheet;
      // the widget's day does not reach it there.
      if (request && !isPhoneWidth()) {
        if (!document.querySelector('[data-calendar-panel]')) window.dispatchEvent(new Event('zen:toggle-calendar'))
        return
      }
      setCalendarAt((prev) => ({ date: request?.date ?? null, add: request?.add ?? false, key: prev.key + 1 }))
      setCalendarOpen(true)
    }
    window.addEventListener('zn:quick-create', onCreate)
    window.addEventListener(SHOW_CALENDAR_EVENT, onCalendar)
    return () => {
      window.removeEventListener('zn:quick-create', onCreate)
      window.removeEventListener(SHOW_CALENDAR_EVENT, onCalendar)
    }
  }, [])

  if (!vault) return null

  const dismissHint = (): void => {
    if (!fabHint) return
    localStorage.removeItem(FAB_HINT_KEY)
    setFabHint(false)
  }

  const toggleFab = (): void => {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
    dismissHint()
    setFabOpen((v) => !v)
  }

  // One floating circle bottom-right; tapping it fans out the nav actions
  // (Adib: "very minimal and clean" — no persistent bar eating the screen).
  // Order: thumb-nearest first. All entries are "do" verbs — Back is
  // navigation, not an action, and lives in the note header instead
  // (useHeaderBackButton): burying it in a modal dial felt off to Adib.
  const fabActions: Array<{ label: string; icon: string; run: () => void }> = [
    // Edit/Read is note-only: switch the open note between reading and editing
    // without digging into the ••• sheet (Adib's ask). Shows the mode you'd
    // switch TO.
    ...(hasOpenNote
      ? [
          {
            label: isPreview ? 'Edit' : 'Read',
            icon: isPreview ? ICONS.rename : ICONS.eye,
            run: () => setEditorMode(isPreview ? 'edit' : 'preview')
          },
          ...(openNoteInTrash
            ? []
            : [
                {
                  label: 'Publish',
                  icon: ICONS.link,
                  run: () => runCommand('note.publish')
                }
              ])
        ]
      : []),
    { label: 'More', icon: ICONS.more, run: () => setSheetOpen(true) },
    // Always listed, daily notes on or off: off, it says how to turn them on.
    { label: 'Calendar', icon: ICONS.calendar, run: showCalendar },
    { label: 'Browse', icon: ICONS.sidebar, run: () => setDrawerOpen(true) },
    { label: 'Search', icon: ICONS.search, run: showSearch }
  ]

  // Creating sits on the bottom edge beside the ensō, one tap each
  // (zennotesandroid#101), so the column above stays navigation and grows no
  // taller for it. `+` is the full Create sheet, in the spot the New pill
  // held, so the tap that opened Create still does, under the same name.
  const createActions: Array<{ label: string; caption: string; icon: string; run: () => void }> = [
    { label: 'Quick note', caption: 'Quick', icon: ICONS.quick, run: () => runCommand('note.new.quick') },
    { label: 'New note', caption: 'Note', icon: ICONS.note, run: () => runCommand('note.new.inbox') },
    { label: 'New task', caption: 'Task', icon: ICONS.task, run: () => runCommand('task.new') },
    { label: 'New', caption: 'New…', icon: ICONS.capture, run: () => setCreateOpen(true) }
  ]

  return (
    <>
      {fabOpen && (
        <>
          <div
            className="zn-mobile-fab-backdrop"
            role="presentation"
            onClick={() => setFabOpen(false)}
          />
          <div className="zn-mobile-fab-menu" role="menu" aria-label="Navigation">
            {fabActions.map((action) => (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setFabOpen(false)
                  action.run()
                }}
              >
                {action.label}
                <Icon d={action.icon} />
              </button>
            ))}
          </div>
          <div className="zn-mobile-fab-create" role="group" aria-label="Create">
            {createActions.map((action) => (
              <button
                key={action.label}
                type="button"
                aria-label={action.label}
                onClick={() => {
                  setFabOpen(false)
                  // After the dial closes, the way the Create sheet runs its rows.
                  window.setTimeout(action.run, 30)
                }}
              >
                <span className="zn-mobile-fab-create-face">
                  <Icon d={action.icon} />
                </span>
                {action.caption}
              </button>
            ))}
          </div>
        </>
      )}
      {fabHint && !fabOpen && (
        <button type="button" className="zn-mobile-fab-hint" onClick={toggleFab}>
          Everything starts here
          <span>notes · search · settings</span>
        </button>
      )}
      <button
        type="button"
        aria-label={fabOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={fabOpen}
        className={`zn-mobile-fab${fabOpen ? ' open' : ''}${fabHint ? ' hinting' : ''}`}
        onClick={toggleFab}
      >
        <img src={ensoUrl} alt="" aria-hidden="true" />
      </button>
      {sheetOpen && <ActionSheet onClose={() => setSheetOpen(false)} />}
      {createOpen && <CreateSheet onClose={() => setCreateOpen(false)} />}
      {calendarOpen && (
        <CalendarSheet
          key={calendarAt.key}
          date={calendarAt.date}
          focusAdd={calendarAt.add}
          onClose={closeCalendar}
        />
      )}
    </>
  )
}

/**
 * Phone-layout normalization, applied every time a workspace finishes
 * restoring — app launch AND vault switches/creates/connects (the restore
 * cycle flips workspaceRestored false→true on each). The desktop-sized
 * panels close on every edge; where the user LANDS depends on which edge
 * this is (#2):
 *
 * - Cold launch honors the restored workspace: the note (or virtual view)
 *   that was active when iOS killed the app shows again, and a null
 *   activeTab means the user left from Home, so Home renders. Backgrounding
 *   must not cost the user their place.
 * - Vault switches/creates/connects land on Home. The old vault's note tabs
 *   are gone, but vault-independent virtual tabs (zen://tasks…) survive a
 *   switch — without this, every new vault greeted the user with the
 *   previous vault's Tasks view.
 */
// Survives shell remounts: the cold-launch landing must run exactly once per
// process, not once per MobileShellRoot mount.
let launchLandingDone = false

function usePhoneLayoutBoot(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let wasRestored = false
    const restoreLanding = createRestoreLanding()
    // On an iPad the whole shell remounts when a Split View resize crosses
    // the phone-layout boundary (MobileShellGate). That remount must close
    // the desktop-sized panels — they don't fit — but it is NOT a launch:
    // re-running the landing logic below would yank the user off their note.
    const flipRemount = launchLandingDone
    // The Home witness, captured BEFORE the store's restore runs. Mobile's
    // Home state persists as `activeTab: null` with tabs kept open behind it
    // — a state desktop can't reach, so the store's restore sanitizer
    // coerces that null to the first open tab and the restored store can't
    // tell "left from Home" apart from "left in a note". Only the raw
    // snapshot knows, and it must be read now: after restore, the first
    // persist rewrites it with the coerced tab. (Kill-during-debounce
    // caveat: the file trails the store's localStorage cache by up to
    // 1.5s of debounce, so a kill inside that window can land one launch
    // in the note the user had just left. Once, and recoverable — the
    // cache itself is keyed by a vault root the shell doesn't know yet.)
    let persistedHome: boolean | null = null
    void readPersistedHomeState().then(value => { persistedHome = value })
    const apply = (): void => {
      const restored = getWorkspaceSnapshot().restored
      const edge = restored && !wasRestored
      wasRestored = restored
      if (!edge) return
      // The landing is a note (or view) opened to read. Closing a restored
      // sidebar that held the keyboard focus hands it to the editor (core's
      // App, #353), and the restored note's pane focuses itself as it mounts:
      // after the Layout reload from the desktop layout, where the sidebar was
      // open and focused and the web view still held the focus, that raised
      // the keyboard over the restored note. The hold lasts until the landing
      // is on screen, however slow the vault (landing-hold.ts).
      void holdLanding(async () => {
        land()
        await landingOnScreen()
      }).catch(reportActionError)
    }
    const land = (): void => {
      // Panels close, and daily/weekly notes must not auto-summon the
      // calendar over a phone-sized editor (it's one tap away in •••).
      configureWorkspacePresentation({ sidebarVisible: false, noteListVisible: false, automaticCalendar: false })
      const landing = restoreLanding(activeVault())
      if (landing === 'preserve') return
      if (landing === 'home') {
        goHome()
        return
      }
      if (flipRemount) return
      launchLandingDone = true
      // Cold launch: land where the user left (#2). A persisted null
      // activeTab (or no snapshot, or an unreadable one) means Home;
      // anything else keeps the restored note/view on screen. `null` — the
      // witness read somehow still in flight — falls back to Home, the
      // pre-#2 behavior, rather than guessing a note. The Start screen
      // setting (start-screen.ts) overrides all of that with Home.
      if (persistedHome !== false || getStartScreen() === 'home') goHome()
      // First run only: land IN the seeded welcome note (reading mode — no
      // keyboard) instead of on a Home screen with nothing to do. Home stays
      // one Back tap away. The pane mode is set through the store before the
      // note opens so the pane never flashes edit mode.
      if (localStorage.getItem(WELCOME_PENDING_KEY)) {
        localStorage.removeItem(WELCOME_PENDING_KEY)
        void openNote(WELCOME_NOTE_PATH, { mode: 'preview' }).catch(reportActionError)
      }
    }
    const unsub = subscribeWorkspace(apply)
    apply()
    return () => unsub()
  }, [])
}

/** Resolves once the landing has nothing left to load: at once for Home or
 *  a view, and for a note once its editor is on screen (or at the cap). */
function landingOnScreen(): Promise<void> {
  if (getShellSnapshot().selectedPath === null) return Promise.resolve()
  return new Promise((resolve) => {
    const ready = (): boolean => document.querySelector('.zn-app-shell .cm-editor .cm-content') !== null
    if (ready()) {
      resolve()
      return
    }
    const observer = new MutationObserver(() => {
      if (!ready()) return
      observer.disconnect()
      resolve()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    window.setTimeout(() => {
      observer.disconnect()
      resolve()
    }, LANDING_HOLD_CAP_MS)
  })
}

/**
 * Mirror of the editor's `openWikilink` (cm-wikilink-render.ts, not exported)
 * built from the same shared helpers, minus the desktop editor-refocus (we
 * don't want the soft keyboard popping up after a navigation tap).
 */
function openWikilinkFromTouch(target: string): void {
  void openWikilink(target).catch(reportActionError)

}

/**
 * Tap-to-follow wikilinks in the editor. The shared extension follows links
 * on `mousedown`, but on iOS the touch moves the CodeMirror selection, which
 * reveals the raw `[[...]]` source and removes the rendered link before any
 * mouse event fires, so taps just placed the caret (spec 06 wants tap =
 * navigate). A table cell draws its links on its own, also following on
 * `mousedown`, and there the first tap sent no mouse event at all.
 *
 * So the shell notes the link on touchstart, before CodeMirror can redraw it,
 * and follows on the release if the touch stayed a tap (link-tap.ts). Cancelling
 * that touchend keeps the tap from reaching the editor. A touch that moved, was
 * held, or lost out to a scroll goes on as if no link were there.
 */
function useWikilinkTapNavigation(): void {
  useEffect(() => {
    let pending: (TouchPoint & { target: string }) | null = null
    const onTouchStart = (e: TouchEvent): void => {
      pending = null
      if (e.touches.length !== 1) return
      const target = linkTargetAt(e.target as HTMLElement | null)
      const touch = e.touches[0]!
      if (target) pending = { target, x: touch.clientX, y: touch.clientY, at: e.timeStamp }
    }
    const onTouchMove = (e: TouchEvent): void => {
      const touch = e.touches[0]
      if (!pending || !touch) return
      if (!isLinkTap(pending, { x: touch.clientX, y: touch.clientY, at: pending.at })) pending = null
    }
    const onTouchEnd = (e: TouchEvent): void => {
      const start = pending
      pending = null
      const touch = e.changedTouches[0]
      if (!start || !touch || !isLinkTap(start, { x: touch.clientX, y: touch.clientY, at: e.timeStamp })) return
      e.preventDefault()
      e.stopPropagation()
      openWikilinkFromTouch(start.target)
    }
    const forget = (): void => {
      pending = null
    }
    const passive = { capture: true, passive: true }
    document.addEventListener('touchstart', onTouchStart, passive)
    document.addEventListener('touchmove', onTouchMove, passive)
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
    document.addEventListener('touchcancel', forget, passive)
    document.addEventListener('pointercancel', forget, passive)
    document.addEventListener('scroll', forget, passive)
    return () => {
      document.removeEventListener('touchstart', onTouchStart, true)
      document.removeEventListener('touchmove', onTouchMove, true)
      document.removeEventListener('touchend', onTouchEnd, true)
      document.removeEventListener('touchcancel', forget, true)
      document.removeEventListener('pointercancel', forget, true)
      document.removeEventListener('scroll', forget, true)
    }
  }, [])
}

/**
 * Breadcrumb navigation (phone): tapping a folder crumb runs the shared
 * `setView({ folder, subpath })` — invisible on a phone — so the shell opens
 * the mobile drawer as the visible response, SCOPED to the folder that was
 * tapped (reading the subpath setView just wrote to the store) rather than
 * always resetting to the vault root.
 */
function useBreadcrumbDrawerNav(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const onClick = (e: MouseEvent): void => {
      const crumb = (e.target as HTMLElement | null)?.closest?.('button[data-crumb-menu]')
      if (!crumb) return
      // Defer so app-core's own onClick (setView) has run; then the store's
      // view holds the tapped folder's subpath, which is exactly the drawer's
      // drill-down path (both are relative to the primary notes area).
      window.setTimeout(() => {
        const view = getWorkspaceSnapshot().folder
        const subpath = view?.kind === 'folder' ? view.subpath : ''
        setDrawerOpen(true, subpath)
      }, 0)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
}

/**
 * Long-press → context menu. Desktop flows (folder/note actions, tag filters,
 * tab menus) hang off `onContextMenu`, which iOS never fires. A 450ms
 * single-finger press on chrome surfaces (sidebar, breadcrumb, note list —
 * NOT the editor, which keeps native text selection) synthesizes a
 * `contextmenu` MouseEvent that React's existing handlers pick up.
 *
 * The task surfaces (list rows, kanban cards, calendar day cells) joined in
 * upstream 2.21: the shared task menu is where "Mark in progress" lives, so
 * without them a task state that desktop right-clicks into existence would be
 * unreachable on the phone. The calendar's per-task rows carry no stable
 * selector upstream; those tasks offer the same menu from the List view.
 * The board's column and lane headers joined in upstream 2.80: Set WIP
 * limit… lives only in a column header's menu, and a lane header's menu
 * folds lanes, so without a long-press there they are out of reach.
 * A database Board's cards joined in upstream 2.81: a card moves by HTML
 * drag and drop, which a WKWebView on an iPhone never starts, so its menu's
 * Move to rows are the only way a card changes column on the phone.
 * A database Board's column headers joined in upstream 2.82: Column color…
 * on an empty column lives only in the header's menu.
 * A database Table's rows have had a menu all along (Open page, Delete row):
 * without a long-press there, the release just opened the cell for editing.
 * So have the Files view's rows (Copy embed, Rename, Move to Trash) and the
 * Tags view's selected chips (Unselect others, Clear all tags).
 * The Tasks view's saved filter chips have one too (Apply, Rename…, Delete),
 * and it is the only place a saved filter is renamed or deleted: without a
 * long-press, a phone could save a filter (2.96 made saved where: queries a
 * thing people keep) and never take it away again.
 */
const LONG_PRESS_SURFACES =
  'aside.glass-sidebar, header.glass-header, section.glass-column, [data-tab-menu-target], ' +
  '[data-task-row], [data-kanban-task-id], [data-cal-day], [data-saved-filter], ' +
  '[data-kanban-column-header], [data-kanban-lane-header], [data-db-board-card], [data-db-board-column-header], ' +
  'tr.group\\/row, li > div[role="button"].group[title], button[title^="Click to remove"]'

function useLongPressContextMenu(): void {
  useEffect(() => {
    let timer: number | null = null
    let startX = 0
    let startY = 0
    let pressTarget: HTMLElement | null = null
    let suppressNextClickUntil = 0

    const cancel = (): void => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      pressTarget = null
    }

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return
      const t = e.target as HTMLElement | null
      if (!t || typeof t.closest !== 'function') return
      if (t.closest('.cm-editor') || t.closest('input, textarea')) return
      // Note rows have their own long-press (note-row-gestures.ts → the note
      // sheet); a synthesized contextmenu there would open app-core's desktop
      // menu on top of it.
      if (t.closest(NOTE_ROW_SELECTOR)) return
      if (!t.closest(LONG_PRESS_SURFACES)) return
      const touch = e.touches[0]!
      startX = touch.clientX
      startY = touch.clientY
      pressTarget = t
      timer = window.setTimeout(() => {
        timer = null
        const el = pressTarget
        pressTarget = null
        if (!el || !el.isConnected) return
        void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {})
        // The finger lift emits a synthetic mousedown/mouseup/click sequence;
        // ContextMenu closes on window mousedown, so swallow the whole burst
        // or the menu vanishes the instant it opens.
        suppressNextClickUntil = Date.now() + 700
        el.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: startX,
            clientY: startY
          })
        )
      }, 450)
    }

    const onTouchMove = (e: TouchEvent): void => {
      if (timer === null) return
      const touch = e.touches[0]!
      if (Math.abs(touch.clientX - startX) > 10 || Math.abs(touch.clientY - startY) > 10) {
        cancel()
      }
    }

    const suppressMouse = (e: MouseEvent): void => {
      if (Date.now() < suppressNextClickUntil) {
        e.preventDefault()
        e.stopPropagation()
        if (e.type === 'click') suppressNextClickUntil = 0
      }
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', cancel, { passive: true, capture: true })
    document.addEventListener('touchcancel', cancel, { passive: true, capture: true })
    document.addEventListener('mousedown', suppressMouse, true)
    document.addEventListener('mouseup', suppressMouse, true)
    document.addEventListener('click', suppressMouse, true)
    return () => {
      cancel()
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', cancel, { capture: true } as never)
      document.removeEventListener('touchcancel', cancel, { capture: true } as never)
      document.removeEventListener('mousedown', suppressMouse, true)
      document.removeEventListener('mouseup', suppressMouse, true)
      document.removeEventListener('click', suppressMouse, true)
    }
  }, [])
}

/**
 * Placeholders like "Filter…  /  to focus" carry a keyboard hint that just
 * truncates on a phone — trim them as the inputs mount.
 */
function usePlaceholderCleanup(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const clean = (root: ParentNode): void => {
      for (const input of root.querySelectorAll<HTMLInputElement>(
        'input[placeholder*="to focus"]'
      )) {
        input.placeholder = input.placeholder.split('/')[0]!.trim()
      }
    }
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof HTMLElement) clean(node)
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    clean(document)
    return () => observer.disconnect()
  }, [])
}

/**
 * The Tags view's empty state ("Pick one or more tags above…") assumes tags
 * exist. On a vault with none it teaches nothing — a Discord report read it
 * as "tags can only be searched". App-core is consumed read-only, so patch
 * the copy in the DOM the way usePlaceholderCleanup patches placeholders;
 * if upstream ever rewords the string this quietly becomes a no-op.
 */
const TAGS_EMPTY_STOCK = 'Pick one or more tags above to see matching notes.'
const TAGS_EMPTY_TEACH =
  'No tags yet. Create one by typing # in any note, like #ideas. Every tag you write shows up here.'

function useTagsEmptyStateHint(): void {
  useEffect(() => {
    const current = (): 'loading' | 'tagless' | 'tagged' => {
      if (!isMobileNoteIndexReady() || !getShellSnapshot().workspaceRestored) return 'loading'
      return getTagPresenceSnapshot().hasTags ? 'tagged' : 'tagless'
    }
    let previous = current()
    const patch = (el: HTMLElement, from: string, to: string): void => {
      if (el.tagName === 'DIV' && el.childElementCount === 0 && el.textContent === from) {
        el.textContent = to
      }
    }
    const apply = (root: ParentNode): void => {
      const state = current()
      if (state === 'loading') return
      const [from, to] =
        state === 'tagless'
          ? [TAGS_EMPTY_STOCK, TAGS_EMPTY_TEACH]
          : [TAGS_EMPTY_TEACH, TAGS_EMPTY_STOCK]
      if (root instanceof HTMLElement) patch(root, from, to)
      for (const el of root.querySelectorAll<HTMLElement>('div')) {
        patch(el, from, to)
      }
    }
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          const element = node instanceof HTMLElement ? node : node.parentElement
          if (element) apply(element)
        }
        if (m.type === 'characterData' && m.target.parentElement) {
          apply(m.target.parentElement)
        }
      }
    })
    observer.observe(document.body, { childList: true, characterData: true, subtree: true })
    // Re-scan the document only when the derived tagged/tagless state changes;
    // unrelated store updates and ordinary keystrokes never query the DOM.
    const update = (): void => {
      const next = current()
      if (next !== previous) { previous = next; apply(document) }
    }
    const unsubTags = subscribeTagPresence(update)
    const unsubShell = subscribeShell(update)
    const unsub = (): void => { unsubTags(); unsubShell() }
    apply(document)
    return () => {
      observer.disconnect()
      unsub()
    }
  }, [])
}

/**
 * Edge-swipe drawer gestures (spec 07): swipe right from the left screen edge
 * to open the sidebar drawer; swipe left anywhere on the open drawer to close
 * it. Edge-start only, so editor text selection and horizontal scrollers
 * (kanban, toolbars) are never hijacked. (A swipe-to-go-back variant was
 * tried 2026-07-16 and reverted at Adib's request — back lives in the
 * header chevron.)
 */
function useEdgeSwipeDrawer(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const EDGE = 28
    const TRIGGER = 55
    const SLOP = 40
    let tracking: 'open' | 'close' | null = null
    let startX = 0
    let startY = 0

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return
      const t = e.touches[0]!
      startX = t.clientX
      startY = t.clientY
      if (!isDrawerOpen() && t.clientX <= EDGE) {
        tracking = 'open'
      } else if (
        isDrawerOpen() &&
        (e.target as HTMLElement | null)?.closest?.('.zn-mobile-drawer') &&
        // Rows with left-swipe actions own their horizontal gestures
        // (SwipeRow sets [data-zn-swipe] only when it has leftActions) —
        // without this carve-out a left row-swipe would also close the
        // drawer. Action-less rows (folders) keep the close gesture.
        !(e.target as HTMLElement | null)?.closest?.('[data-zn-swipe]')
      ) {
        tracking = 'close'
      } else {
        tracking = null
      }
    }

    const onTouchMove = (e: TouchEvent): void => {
      if (!tracking) return
      // A row that claimed this touch (pin swipe on an action-less folder
      // row — those rows carry no [data-zn-swipe] carve-out) owns it: a pin
      // swipe wound back leftward must not slam the drawer shut mid-gesture.
      if (tracking === 'close' && isSwipeRowGestureActive()) {
        tracking = null
        return
      }
      const t = e.touches[0]!
      const dx = t.clientX - startX
      const dy = Math.abs(t.clientY - startY)
      if (dy > SLOP) {
        tracking = null
        return
      }
      if (tracking === 'open' && dx > TRIGGER) {
        tracking = null
        setDrawerOpen(true)
      } else if (tracking === 'close' && dx < -TRIGGER) {
        tracking = null
        setDrawerOpen(false)
      }
    }

    const onTouchEnd = (): void => {
      tracking = null
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
    }
  }, [])
}

/**
 * Horizontal flick over the note surface. What it does is the user's choice
 * (Settings → Appearance → Swipe gestures, zennotesandroid#24, ported for
 * parity): by default it opens the previous (swipe right) or next (swipe
 * left) note, in EXACTLY the order the Browse drawer shows for that folder
 * (note-order.ts, pinned first); either direction can instead open Browse or
 * the note outline — the Obsidian-style sidebar swipes — or do nothing.
 *
 * Deliberately strict about what counts as a flick — everything horizontal
 * on this surface already means something else somewhere:
 * - starts near a screen edge belong to the drawer gesture (and future
 *   system back-gesture surfaces) — skipped;
 * - anything inside a horizontally scrollable element (tables, code blocks,
 *   kanban) that can still scroll in the flick direction is a scroll;
 * - an active text selection means the user is adjusting it — never navigate;
 * - slow drags are selections or hesitation, not flicks (max 400ms);
 * - two-finger touches belong to pinch-to-resize.
 *
 * (Swipe-to-go-BACK was tried 2026-07-16 and reverted at Adib's request —
 * this is prev/next within a folder, a different gesture, added with the
 * rest of the gesture pass on 2026-08-17.)
 */
function useNoteSwipeGestures(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const EDGE = 40
    const TRIGGER = 80
    const VSLOP = 44
    const MAX_MS = 400
    let start: { x: number; y: number; t: number; target: EventTarget | null; host: ReturnType<typeof captureMobileWorkspace> } | null = null

    const horizontallyScrollableAncestor = (
      el: HTMLElement | null,
      dir: -1 | 1
    ): boolean => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 1) {
          const canLeft = n.scrollLeft > 0
          const canRight = n.scrollLeft + n.clientWidth < n.scrollWidth - 1
          if ((dir === 1 && canLeft) || (dir === -1 && canRight)) return true
        }
      }
      return false
    }

    const onTouchStart = (e: TouchEvent): void => {
      start = null
      if (e.touches.length !== 1 || isDrawerOpen()) return
      const t = e.touches[0]!
      if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return
      const target = e.target as HTMLElement | null
      // Only over the note surface — not the toolbar, FAB, sheets, headers.
      if (!target?.closest?.('.cm-editor, .prose-zen')) return
      start = { x: t.clientX, y: t.clientY, t: Date.now(), target, host: captureMobileWorkspace() }
    }

    const onTouchEnd = (e: TouchEvent): void => {
      const s0 = start
      start = null
      if (!s0 || !s0.host.isCurrent() || e.changedTouches.length !== 1) return
      if (Date.now() - s0.t > MAX_MS) return
      const t = e.changedTouches[0]!
      const dx = t.clientX - s0.x
      const dy = Math.abs(t.clientY - s0.y)
      if (Math.abs(dx) < TRIGGER || dy > VSLOP || dy > Math.abs(dx) / 2) return
      const sel = window.getSelection()
      if ((sel && !sel.isCollapsed) || hasEditorSelection()) return
      const dir: -1 | 1 = dx < 0 ? -1 : 1
      if (horizontallyScrollableAncestor(s0.target as HTMLElement | null, dir)) return

      const prefs = getGesturePrefs()
      const action = dir === -1 ? prefs.swipeLeft : prefs.swipeRight
      if (action === 'off') return
      if (action === 'browse') {
        setDrawerOpen(true)
        return
      }
      if (action === 'outline') { showOutline(); return }
      const shell = getShellSnapshot()
      const activePath = shell.selectedNote?.path
      if (!activePath) return
      const next = getAdjacentNotePath(shell, activePath, dir === -1 ? 'next' : 'previous',
        getPinnedNotes(activeVaultStateKey()))
      if (next) void openNote(next)

    }

    const onTouchMove = (e: TouchEvent): void => {
      // A second finger arriving means pinch — abandon.
      if (e.touches.length > 1) start = null
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
    }
  }, [])
}

/**
 * Pull down for a quick action (zennotesandroid#24, Obsidian's "pull-down quick
 * action"): with the note scrolled to the top, dragging down past the
 * threshold and releasing opens the command palette by default — or search,
 * or the new-note sheet, or nothing (Settings → Appearance → Swipe gestures).
 *
 * Deliberately strict, since an over-scroll at the top of a note is common:
 * the touch must START at scrollTop 0 (a flick that merely ends at the top
 * never qualifies), travel mostly vertically, and cross the threshold before
 * release; a floating hint shows what release will do and the threshold
 * crossing buzzes once. Text selection and second fingers abandon it. Note
 * surface only — the drawer keeps its own pull-to-refresh.
 */
function usePullDownAction(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const TRIGGER = 88
    const HSLOP = 40
    let start: { x: number; y: number } | null = null
    let armed = false
    let hint: HTMLDivElement | null = null

    const actionLabel = (): string => {
      const a = getGesturePrefs().pullDown
      return a === 'search' ? 'search' : a === 'new' ? 'a new note' : 'commands'
    }
    const showHint = (progress: number, ready: boolean): void => {
      if (!hint) {
        hint = document.createElement('div')
        hint.className = 'zn-pull-hint'
        document.body.appendChild(hint)
      }
      hint.textContent = `${ready ? 'Release' : 'Pull'} for ${actionLabel()}`
      hint.style.opacity = String(Math.min(1, progress))
      hint.classList.toggle('is-ready', ready)
    }
    const hideHint = (): void => {
      hint?.remove()
      hint = null
    }
    const reset = (): void => {
      start = null
      armed = false
      hideHint()
    }
    const scrollTopOf = (el: HTMLElement | null): number => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1) return n.scrollTop
      }
      return 0
    }

    const onTouchStart = (e: TouchEvent): void => {
      reset()
      if (e.touches.length !== 1 || isDrawerOpen() || isMobileSheetOpen()) return
      if (getGesturePrefs().pullDown === 'off') return
      const t = e.touches[0]!
      const target = e.target as HTMLElement | null
      if (!target?.closest?.('.cm-editor, .prose-zen')) return
      if (scrollTopOf(target) > 0) return
      start = { x: t.clientX, y: t.clientY }
    }

    const onTouchMove = (e: TouchEvent): void => {
      if (!start) return
      if (e.touches.length > 1) {
        reset()
        return
      }
      const t = e.touches[0]!
      const dx = Math.abs(t.clientX - start.x)
      const dy = t.clientY - start.y
      if (dx > HSLOP && dx > dy) {
        reset()
        return
      }
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) {
        reset()
        return
      }
      if (dy <= 0) {
        armed = false
        hideHint()
        return
      }
      const ready = dy >= TRIGGER
      if (ready && !armed) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
      armed = ready
      showHint(dy / TRIGGER, ready)
    }

    const onTouchEnd = (): void => {
      const fire = armed && start !== null
      reset()
      if (!fire) return
      const action = getGesturePrefs().pullDown
      if (action === 'palette') showCommandPalette()
      else if (action === 'search') showSearch()
      else if (action === 'new') window.dispatchEvent(new Event('zn:quick-create'))
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    document.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
      document.removeEventListener('touchcancel', onTouchEnd, { capture: true } as never)
      hideHint()
    }
  }, [])
}

/**
 * Pinch to resize the editor font: two fingers over the note surface scale
 * app-core's `editorFontSize` pref (12–28px), which already persists and
 * applies to editor + preview. Steps are applied live during the pinch;
 * touchmove is non-passive so the page doesn't scroll under the gesture
 * (page zoom itself is off via user-scalable=no).
 */
function usePinchFontSize(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const MIN = 12
    const MAX = 28
    let base: { dist: number; size: number } | null = null

    const dist = (e: TouchEvent): number => {
      const a = e.touches[0]!
      const b = e.touches[1]!
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    }

    const overNote = (e: TouchEvent): boolean => {
      for (const t of [e.touches[0]!, e.touches[1]!]) {
        const el = document.elementFromPoint(t.clientX, t.clientY)
        if (!el?.closest?.('.cm-editor, .prose-zen')) return false
      }
      return true
    }

    const onTouchMove = (e: TouchEvent): void => {
      if (!base || e.touches.length !== 2) return
      e.preventDefault()
      const next = Math.round(base.size * (dist(e) / base.dist))
      if (!Number.isFinite(next)) return
      const clamped = Math.max(MIN, Math.min(MAX, next))
      if (getSettingsSnapshot().editorFontSize !== clamped) {
        // Live-apply WITHOUT the store action: setEditorFontSize runs a full
        // prefs serialize + localStorage write per call, which would fire on
        // every px crossed mid-pinch. Persistence happens once in endPinch.
        setEditorFontSize(clamped, { persist: false })
      }
    }

    // The non-passive touchmove listener exists only while a pinch is live:
    // WebKit turns off threaded scrolling wherever a non-passive touchmove
    // listener is registered, so keeping one on `document` for the app's
    // lifetime would make EVERY scroll wait on the main thread.
    const attachMove = (): void =>
      document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true })
    const detachMove = (): void =>
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)

    const endPinch = (): void => {
      if (!base) return
      detachMove()
      base = null
      // Persist the final size once (the store action runs savePrefs).
      setEditorFontSize(getSettingsSnapshot().editorFontSize)
    }

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 2 || isDrawerOpen() || !overNote(e)) {
        endPinch()
        return
      }
      const d = dist(e)
      // Two contacts at (almost) one point give no usable scale base — and a
      // zero base.dist would turn the ratio into NaN font sizes.
      if (d < 1) return
      base = { dist: d, size: getSettingsSnapshot().editorFontSize }
      attachMove()
    }

    const onTouchEnd = (e: TouchEvent): void => {
      if (e.touches.length < 2) endPinch()
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    document.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true })
    return () => {
      detachMove()
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
      document.removeEventListener('touchcancel', onTouchEnd, { capture: true } as never)
    }
  }, [])
}

/**
 * Right-hand panels (calendar/outline/connections/comments) render as
 * full-screen sheets on phones (CSS) — this injects a floating Done button
 * that dispatches app-core's own `zen:close-right-panel` event, since the
 * panels' open state lives inside EditorPane.
 */
/**
 * Desktop-only commands that app-core registers without a runtime gate. None
 * of these can work on iOS (App Store owns updates; no app zoom, floating
 * windows, or PDF export pipeline) — hide their palette rows on any device
 * width. Matched by title prefix against each row's text. A hidden row never
 * takes the highlight or Return (palette-hidden-rows.ts).
 */
const DESKTOP_ONLY_COMMAND_TITLES = [
  'Open Help',
  'Check for Updates',
  'Zoom In',
  'Zoom Out',
  'Reset Zoom',
  'Open in Floating Window',
  'Export Note as PDF',
  'Show Onboarding Wizard'
]

/** Additionally hidden in the phone LAYOUT: splits/panes, tabs and the
 *  (replaced) sidebar exist in the desktop-like layout but not in the phone
 *  one, and Focus Editor is a keyboard move with nothing to do on a touch
 *  screen. Both titles of a toggling command are named: which one shows
 *  depends on its state. The
 *  Timeline (core 2.79) is a keyboard-driven side panel, its keys and hover
 *  previews included, that would draw as a sheet over the very note a pick
 *  opens; the phone's Tasks view already lists tasks by date. Toggle Status
 *  Bar would change nothing: the phone draws its strip only while Cloud needs
 *  attention (its Settings row hides in mobile.css for the same reason). */
const PHONE_LAYOUT_HIDDEN_COMMAND_TITLES = [
  'Customize Note Toolbar', // The phone uses the note action sheet instead.
  'Split Right',
  'Split Down',
  'Switch to Split Mode',
  'Focus Pane Left',
  'Focus Pane Below',
  'Focus Pane Above',
  'Focus Pane Right',
  'Focus Sidebar',
  'Toggle Sidebar',
  'Show Tags in Sidebar',
  'Hide Tags in Sidebar',
  'Toggle Note List Column',
  'Toggle Timeline',
  'Toggle Status Bar',
  'Close Tab',
  'Next Tab',
  'Previous Tab',
  'Pin Tab',
  'Unpin Tab',
  'Close Other Tabs in Pane',
  'Close Tabs to the Right',
  'Open Active Tab Menu',
  'Disable Tabs',
  'Enable Tabs',
  'Light Sidebar',
  'Dark Sidebar',
  'Focus Editor',
  'Enable Auto-Reveal Active Note',
  'Disable Auto-Reveal Active Note'
]

/** Hidden on phone HARDWARE regardless of layout: drawings are view-only
 *  there (mobile-bridge gates on the device) — creating one opens an
 *  uneditable canvas. ('New Drawing' also catches 'Embed New Drawing' via
 *  the .includes row match; 'Embed Existing Drawing…' stays, embeds
 *  render.) iPads keep these even in a Split View phone-layout window. */
const PHONE_DEVICE_HIDDEN_COMMAND_TITLES = [
  'New Drawing',
  'Embed New Drawing',
  // Minimal would take the note's header, and Back with it (index.html).
  'Interface: Minimal',
  'Interface: Default'
]

function useDesktopCommandCleanup(): void {
  useEffect(() => {
    let raf = 0
    const titles = [
      ...DESKTOP_ONLY_COMMAND_TITLES,
      ...(isPhoneWidth() ? PHONE_LAYOUT_HIDDEN_COMMAND_TITLES : []),
      ...(isPhoneDevice() ? PHONE_DEVICE_HIDDEN_COMMAND_TITLES : [])
    ]
    const sweep = (): void => {
      const palette = document.querySelector('.z-palette')
      if (!palette) return
      // Only the command palette's rows. Every palette shares .z-palette, so
      // on all its buttons a note titled "Next Tab" went missing from Search.
      for (const row of palette.querySelectorAll<HTMLElement>('button[data-cmd-idx]')) {
        // Row text is "<CATEGORY><Title><shortcut>", so match by inclusion.
        const text = row.textContent ?? ''
        if (titles.some((t) => text.includes(t))) {
          row.style.display = 'none'
        }
      }
    }
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(sweep)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    sweep()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * Tasks calendar (phone): a 6-week month grid eats the whole screen, so the
 * shell adds a Week/Month scope. Week mode hides every `data-cal-day` cell
 * outside the week of the selected (or today's) cell — the grid is one flat
 * 42-cell list, so a week is a contiguous 7-cell run. A Week|Month segmented
 * control is injected next to the calendar's own Today button (a single
 * action-labeled pill read as a status chip, not a button — Adib's feedback).
 *
 * The chevrons beside it are core's month steps. In Week mode they step a
 * week: a tap on one is turned into core's own tap on the day a week away,
 * which selects that day and follows it into its month, so the week shown
 * (built around the selected day) moves by one. A day the month's six weeks
 * do not hold is picked once core's chevron has turned the month.
 */
const CAL_SCOPE_KEY = 'zn-mobile:cal-scope'
const CAL_STEP_BUTTONS =
  "[data-tasks-toolbar] button[title^='Previous month'], [data-tasks-toolbar] button[title^='Next month']"
/** Frames to wait for the next month's grid after core's chevron turns it. */
const CAL_STEP_FRAMES = 30

function useCalendarWeekMode(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let control: HTMLDivElement | null = null
    let raf = 0
    let stepRaf = 0

    const scope = (): 'week' | 'month' =>
      localStorage.getItem(CAL_SCOPE_KEY) === 'month' ? 'month' : 'week'

    // The date calendar (a note's panel, or the Calendar sheet over Tasks)
    // marks its days the same way; its grid keeps the whole month.
    const tasksCalendarCells = (): HTMLButtonElement[] =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-cal-day]')).filter(
        (cell) => !cell.closest('[data-calendar-panel]')
      )
    const calendarDays = (cells: HTMLButtonElement[]): CalendarDay[] =>
      cells.map((cell) => ({ iso: cell.dataset.calDay ?? '', selected: cell.className.includes('ring-2') }))

    const apply = (): void => {
      const cells = tasksCalendarCells()
      const todayBtn = document.querySelector<HTMLElement>("button[title='Today (gt)']")
      if (cells.length === 0 || !todayBtn) {
        control?.remove()
        control = null
        document.documentElement.classList.remove('zn-cal-week')
        return
      }
      if (!control || !control.isConnected) {
        control = document.createElement('div')
        control.className = 'zn-cal-scope'
        control.setAttribute('role', 'group')
        control.setAttribute('aria-label', 'Calendar scope')
        for (const s of ['week', 'month'] as const) {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.dataset.scope = s
          btn.textContent = s === 'week' ? 'Week' : 'Month'
          btn.addEventListener('click', () => {
            localStorage.setItem(CAL_SCOPE_KEY, s)
            apply()
          })
          control.appendChild(btn)
        }
        todayBtn.insertAdjacentElement('afterend', control)
      }
      const week = scope() === 'week'
      for (const btn of control.querySelectorAll<HTMLButtonElement>('button')) {
        const active = btn.dataset.scope === (week ? 'week' : 'month')
        btn.classList.toggle('is-active', active)
        btn.setAttribute('aria-pressed', String(active))
      }
      document.documentElement.classList.toggle('zn-cal-week', week)
      // VoiceOver reads the chevrons by their title, which names a month.
      for (const step of document.querySelectorAll<HTMLButtonElement>(CAL_STEP_BUTTONS)) {
        if (week) step.setAttribute('aria-label', step.title.startsWith('Next') ? 'Next week' : 'Previous week')
        else step.removeAttribute('aria-label')
      }
      if (!week) {
        for (const cell of cells) cell.style.display = ''
        return
      }
      // Anchor: the selected cell (accent ring) if present, else today, else
      // the second row (first row is often entirely the previous month).
      const idx = weekAnchorIndex(calendarDays(cells), localIsoDate(new Date()))
      const start = Math.floor(idx / 7) * 7
      cells.forEach((cell, i) => {
        cell.style.display = i >= start && i < start + 7 ? '' : 'none'
      })
    }

    const tapDay = (iso: string): boolean => {
      const cell = tasksCalendarCells().find((c) => c.dataset.calDay === iso)
      cell?.click()
      return cell !== undefined
    }
    // Core's chevron has turned the month: pick the day once the new grid is drawn.
    const tapDayWhenDrawn = (iso: string, frames = CAL_STEP_FRAMES): void => {
      cancelAnimationFrame(stepRaf)
      stepRaf = requestAnimationFrame(() => {
        if (!tapDay(iso) && frames > 1) tapDayWhenDrawn(iso, frames - 1)
      })
    }
    const onStep = (e: MouseEvent): void => {
      if (scope() !== 'week') return
      const step = (e.target as Element | null)?.closest?.<HTMLButtonElement>(CAL_STEP_BUTTONS)
      if (!step || step.closest('[data-calendar-panel]')) return
      const cells = tasksCalendarCells()
      if (cells.length === 0) return
      const days = calendarDays(cells)
      const anchor = days[weekAnchorIndex(days, localIsoDate(new Date()))]
      const { day, inGrid } = weekStep(
        days.map((d) => d.iso),
        anchor.iso,
        step.title.startsWith('Next') ? 1 : -1
      )
      if (inGrid) {
        // Core's month step never runs; the day's own tap does the rest.
        e.preventDefault()
        e.stopPropagation()
        tapDay(day)
        return
      }
      tapDayWhenDrawn(day)
    }

    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    // Selection changes flip cell classes without adding nodes — reapply on
    // taps anywhere in the grid.
    const onClick = (e: MouseEvent): void => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-cal-day], .zn-cal-scope')) schedule()
    }
    document.addEventListener('click', onClick, true)
    // Capture on the document runs before React's listeners on its root.
    document.addEventListener('click', onStep, true)
    schedule()
    return () => {
      observer.disconnect()
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('click', onStep, true)
      cancelAnimationFrame(raf)
      cancelAnimationFrame(stepRaf)
      control?.remove()
      for (const step of document.querySelectorAll(CAL_STEP_BUTTONS)) step.removeAttribute('aria-label')
      document.documentElement.classList.remove('zn-cal-week')
    }
  }, [])
}

const RIGHT_PANEL_SELECTOR =
  '[data-calendar-panel], [data-connections-panel], [data-comments-panel], .zn-app-shell section[class*="border-l"][class*="shrink-0"], .zn-app-shell aside[class*="border-l"][class*="shrink-0"], .zn-app-shell div[class*="border-l"][class*="shrink-0"][class*="flex-col"]'

/** The reference pane (a pinned note or PDF). It drew as a full-screen sheet
 *  like the other right panels, but it lives outside EditorPane and never
 *  hears `zen:close-right-panel`: Done did nothing over it (and raised the
 *  keyboard for the note underneath), and its header's back chevron left the
 *  note for Home, where reopening the note brought the sheet straight back
 *  (Dave, Discord, 2026-10-27, reported on Android; the same here). */
const REFERENCE_PANE_SELECTOR = '[data-pane-id="pinned-ref"]'

/**
 * Close the top-most right panel, the way its own close control would. The
 * reference pane renders after the editor panes, so it is the one on top; it
 * hides through core's Hide Reference Pane (the pane's own square button),
 * which keeps the pin, so the note's card brings it back with one tap.
 */
function closeRightPanel(): void {
  const reference = document.querySelector<HTMLElement>(REFERENCE_PANE_SELECTOR)
  if (reference && reference.style.display !== 'none') {
    runCommand('ref.toggle')
    return
  }
  window.dispatchEvent(new Event('zen:close-right-panel'))
}

function useRightPanelCloseButton(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let button: HTMLButtonElement | null = null
    let raf = 0
    const sync = (): void => {
      const open = document.querySelector(RIGHT_PANEL_SELECTOR) !== null
      if (open && !button) {
        // Panels are full-screen sheets — a keyboard left over from editing
        // (or a palette hand-off) would cover their lower half.
        ;(document.activeElement as HTMLElement | null)?.blur?.()
        void Keyboard.hide().catch(() => {})
        button = document.createElement('button')
        button.type = 'button'
        button.className = 'zn-panel-close'
        button.textContent = 'Done'
        button.addEventListener('click', closeRightPanel)
        document.body.appendChild(button)
      } else if (!open && button) {
        button.remove()
        button = null
      }
    }
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(sync)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
      button?.remove()
    }
  }, [])
}

/** Close the drawer whenever a note gets selected through any path (search,
 *  wikilinks, deep links) — at phone width it's navigation, not a pane. */
function useDrawerAutoClose(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let lastSelected = getShellSnapshot().selectedPath
    return subscribeShell(() => {
      const s = getShellSnapshot()
      if (s.selectedPath !== lastSelected) {
        lastSelected = s.selectedPath
        if (s.selectedPath) setDrawerOpen(false)
      }
    })
  }, [])
}

// ---------------------------------------------------------------------------
// Settings mobilizer — turns the desktop two-pane Settings dialog into a
// paged flow (section list → detail with a back button). The dialog is a CSS
// grid of <aside> (nav) + content; mobile.css shows one pane at a time based
// on data-zn-view, and this hook drives the attribute + injects the back
// button. Desktop-only sections (Connectors, CLI, Workflows) are hidden by label.
// ---------------------------------------------------------------------------

// Which sections, and why by device: settings-sections.ts.
function hiddenSettingsSections(): Set<string> {
  return new Set(isPhoneDevice() ? PHONE_HIDDEN_SECTIONS : TABLET_HIDDEN_SECTIONS)
}

/** Sub-tabs that are desktop features: 'Search' (ripgrep/fzf binaries don't
 *  exist on iOS) everywhere, and 'Folders' (renaming system folders) on phone
 *  hardware; iPads keep that one in any window size. */
function hiddenSubTabTitles(): Set<string> {
  return new Set(isPhoneDevice() ? PHONE_HIDDEN_SUB_TABS : TABLET_HIDDEN_SUB_TABS)
}

/**
 * Content cleanups that must re-apply as the panel re-renders (switching
 * categories/sub-tabs): hide desktop-only sub-tabs (clicking a visible
 * sibling when the hidden one is active) and the custom-theme authoring
 * block (themes are ~/.config folders — a desktop workflow).
 */
function cleanSettingsContent(panel: HTMLElement): void {
  // Settings search lists the settings of every section and sub-tab, the
  // hidden ones too: "review" offered Review agent edits and a tap opened the
  // Connectors page the section list hides; "key" offered the Vim settings
  // and Quick capture hotkey, which are hidden too. Hide every result that opens a hidden
  // section, sub-tab or row (settings-sections.ts).
  const phone = isPhoneWidth()
  const hiddenSectionIds = new Set([...hiddenSettingsSections()].map((label) => HIDDEN_SECTION_IDS[label]))
  hideSettingsSearchResults(panel, hiddenSectionIds, phone, hiddenSubTabTitles())
  // Core shows its empty state only when nothing matched; every match hidden
  // gets the same one (settings-sections.ts).
  const results = panel.querySelector('aside nav')
  if (results) syncNoMatchesState<HTMLDivElement>(results)
  // The section list too: core rebuilds it when the search empties, so a hide
  // done once at mount let MCP, CLI and Keymap back in after a clear
  // (settings-sections.ts). At every width: on a full-screen iPad the page
  // told the reader to run npm run build.
  const aside = panel.querySelector('aside')
  if (aside) hideSettingsSectionRows(aside, hiddenSettingsSections())
  const hidden = hiddenSubTabTitles()
  const tabs = [...panel.querySelectorAll<HTMLElement>('[role="tab"]')]
  for (const tab of tabs) {
    const title = (tab.textContent ?? '').trim()
    if (!hidden.has(title)) continue
    tab.classList.add('zn-settings-hidden')
    if (tab.getAttribute('aria-selected') === 'true') {
      const fallback = tabs.find(
        (t) => t !== tab && !hidden.has((t.textContent ?? '').trim())
      )
      fallback?.click()
    }
  }
  for (const btn of panel.querySelectorAll<HTMLElement>('button')) {
    const label = (btn.textContent ?? '').trim()
    // Theme authoring and CSS override folders are desktop-filesystem
    // concepts — hide their whole blocks.
    if (label === 'New theme' || label === 'Open overrides folder') {
      const block = btn.closest<HTMLElement>('div.mb-2')?.parentElement
      block?.classList.add('zn-settings-hidden')
    }
    // "Learn how …" links open the Help view, which is hidden on mobile —
    // a dead end.
    if (label.startsWith('Learn how ')) btn.classList.add('zn-settings-hidden')
    // The desktop header's own Done would sit alongside the injected pill on
    // phones, in a different shape (Discord feedback: two Done styles). One
    // affordance: the pill, styled once, shown on both pages.
    if (
      isPhoneWidth() &&
      label === 'Done' &&
      !btn.classList.contains('zn-settings-done')
    ) {
      btn.classList.add('zn-settings-hidden')
    }
  }
}

function mobilizeSettingsPanel(panel: HTMLElement): void {
  if (panel.dataset.znSettings === 'true') return
  panel.dataset.znSettings = 'true'

  // Device-level cleanups (phone AND iPad), re-applied on every re-render.
  cleanSettingsContent(panel)
  let raf = 0
  const contentObserver = new MutationObserver(() => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => cleanSettingsContent(panel))
  })
  contentObserver.observe(panel, { childList: true, subtree: true })

  // Everything below is the phone-only paged treatment.
  if (!isPhoneWidth()) return
  // Opened for a page (Review on the Cloud status row asks for Cloud): start
  // on that page. The section list made people find the page a second time.
  panel.dataset.znView = panel.dataset.settingsTarget ? 'detail' : 'nav'

  const aside = panel.querySelector('aside')
  if (!aside) return

  // Desktop-only nav entries are hidden by cleanSettingsContent, on every
  // change, since core rebuilds this list when its search empties.

  // Any tap on a category row (or a search result) advances to the detail
  // page. Category rows live in `.space-y-0.5` groups; search results in nav.
  aside.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement
      if (target.closest('[class*="space-y-0.5"] button') || target.closest('nav button')) {
        panel.dataset.znView = 'detail'
      }
    },
    true
  )

  // Injected iOS-style back affordance for the detail page.
  const back = document.createElement('button')
  back.type = 'button'
  back.className = 'zn-settings-back'
  back.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5l-7 7 7 7"/></svg>Settings'
  back.addEventListener('click', () => {
    panel.dataset.znView = 'nav'
  })
  panel.appendChild(back)

  // The desktop dialog closes via backdrop click; full-screen has no visible
  // backdrop, so the section list gets an explicit Done.
  const done = document.createElement('button')
  done.type = 'button'
  done.className = 'zn-settings-done'
  done.textContent = 'Done'
  done.addEventListener('click', () => {
    setSettingsVisible(false)
  })
  panel.appendChild(done)
}

function useSettingsMobilizer(): void {
  useEffect(() => {
    // Runs at every width: device-level cleanups apply on iPad too; the
    // paged-navigation treatment inside is phone-gated.
    let raf = 0
    const scan = (attempt: number): void => {
      // The Settings dialog is the only z-modal panel using a two-column grid;
      // it's portaled to document.body, so a global query finds it.
      const panel = document.querySelector<HTMLElement>('.z-modal > div[class*="grid-cols-"]')
      if (panel) {
        mobilizeSettingsPanel(panel)
        return
      }
      if (attempt < 30) raf = requestAnimationFrame(() => scan(attempt + 1))
    }
    const unsub = subscribeSettings(() => {
      if (getSettingsSnapshot().open) {
        cancelAnimationFrame(raf)
        scan(0)
      }
    })
    return () => {
      unsub()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * Palettes (notes search / commands / templates) render full-screen on phones
 * (mobile.css) — with no visible backdrop left to tap, inject a Cancel button
 * next to the input. Escape is dispatched at window level, where every
 * ModalRoot binds its close handler.
 */
function useMobilePaletteCancel(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let raf = 0
    const apply = (): void => {
      for (const dialog of document.querySelectorAll<HTMLElement>('.z-palette [role="dialog"]')) {
        if (dialog.querySelector('.zn-palette-cancel')) continue
        const input = dialog.querySelector('input')
        if (!input) continue
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'zn-palette-cancel'
        btn.textContent = 'Cancel'
        btn.addEventListener('click', () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        })
        input.insertAdjacentElement('afterend', btn)
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * iOS-style back chevron at the START of the note/database header (the
 * breadcrumb row) on phones — one tap, where thumbs expect it, instead of
 * two taps deep in the FAB dial. Jump history when there is one, otherwise
 * pop "up" to Home (history isn't persisted across launches, so without the
 * fallback the button reads as broken after a cold start). Injected per
 * header (panes come and go), like the panel Done buttons.
 */
function useHeaderBackButton(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let raf = 0
    // Back lands on a note that is already there, to be read: the keyboard
    // stays down, as it does for the palette's Go Back (core 2.79).
    const goBack = (): void => {
      if (getShellSnapshot().canGoBack) void openToRead(() => runAppCommand('nav.back')).catch(reportActionError)
      else goHome()
    }
    const apply = (): void => {
      for (const header of document.querySelectorAll<HTMLElement>(
        '.zn-app-shell header.glass-header'
      )) {
        if (header.querySelector('.zn-header-back')) continue
        // The reference sheet's chevron goes back to the note under it.
        const inReference = header.closest(REFERENCE_PANE_SELECTOR) !== null
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'zn-header-back'
        btn.setAttribute('aria-label', inReference ? 'Back to the note' : 'Go back')
        btn.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5l-7 7 7 7"/></svg>'
        btn.addEventListener('click', inReference ? closeRightPanel : goBack)
        header.insertAdjacentElement('afterbegin', btn)
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
      for (const btn of document.querySelectorAll('.zn-header-back')) btn.remove()
    }
  }, [])
}

// --- Kanban card move (touch) ----------------------------------------------
// Desktop moves cards by drag or Shift+H/L; neither works on a phone. Each
// card gets a small move handle that opens a column picker, then edits the
// task's line so it lands in the chosen column. The per-column edits mirror
// app-core's TasksKanban.dropMutationsFor (kept in sync manually).

const KANBAN_NO_VALUE_COLUMN = '__none__'
const KANBAN_MOVE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7l-4 5 4 5M16 7l4 5-4 5M4 12h16"/></svg>'

function kanbanColumnLabel(groupBy: string, id: string): string {
  const status: Record<string, string> = {
    today: 'Today',
    upcoming: 'Upcoming',
    waiting: 'Waiting',
    done: 'Done'
  }
  const priority: Record<string, string> = { high: 'High', med: 'Medium', low: 'Low', none: 'None' }
  if (groupBy === 'status') return status[id] ?? id
  if (groupBy === 'priority') return priority[id] ?? id
  if (id === KANBAN_NO_VALUE_COLUMN) return `No ${groupBy.replace('field:', '')}`
  return id
}

/** A column's title as its header shows it. Core's label covers what the id
 *  map above does not: the No due date and In progress columns (whose ids
 *  read "undated" and "in-progress") and any column the user renamed. The
 *  map is the fallback for a header that shows no title, mid-rename. */
function kanbanColumnHeaderTitle(id: string): string | null {
  for (const col of document.querySelectorAll<HTMLElement>('[data-kanban-column-id]')) {
    if (col.getAttribute('data-kanban-column-id') !== id) continue
    const title = col.querySelector('[data-kanban-column-header] .truncate')?.textContent?.trim()
    if (title) return title
  }
  return null
}

/** Inject a move handle into every Kanban card; on tap it dispatches the task
 *  id + current column so the shell's move sheet can offer the other columns.
 *  Skipped on folder boards (moving isn't defined there). */
function useKanbanMoveHandles(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let raf = 0
    const onHandle = (e: Event): void => {
      e.stopPropagation()
      e.preventDefault()
      const card = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-kanban-task-id]')
      const taskId = card?.getAttribute('data-kanban-task-id')
      if (!taskId) return
      const currentCol =
        card
          ?.closest<HTMLElement>('[data-kanban-column-id]')
          ?.getAttribute('data-kanban-column-id') ?? null
      window.dispatchEvent(new CustomEvent('zen:kanban-move', { detail: { taskId, currentCol } }))
    }
    const ensure = (): void => {
      if (getTasksSnapshot().groupBy === 'folder') {
        for (const b of document.querySelectorAll('.zn-kanban-move')) b.remove()
        return
      }
      for (const card of document.querySelectorAll<HTMLElement>('[data-kanban-task-id]')) {
        if (card.querySelector('.zn-kanban-move')) continue
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'zn-kanban-move'
        btn.setAttribute('aria-label', 'Move to column')
        btn.innerHTML = KANBAN_MOVE_SVG
        btn.addEventListener('click', onHandle)
        // Don't let the press start a card drag or open the note.
        btn.addEventListener('pointerdown', (ev) => ev.stopPropagation())
        card.appendChild(btn)
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(ensure)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
      for (const b of document.querySelectorAll('.zn-kanban-move')) b.remove()
    }
  }, [])
}

function kanbanApplyMove(taskId: string, columnId: string, host: ReturnType<typeof captureMobileWorkspace>, groupBy: KanbanGroupBy): void {
  void moveTaskToColumn(host, taskId, groupBy, columnId).catch(reportActionError)

}

/**
 * Long-press-and-drag to move a Kanban card between columns (the second,
 * gesture-based option alongside the ↔ handle). app-core's own card drag is
 * pointer-based but never engages on touch — any finger move becomes a native
 * scroll before the drag threshold is crossed. A ~350ms long-press
 * disambiguates: hold to lift the card (haptic + a floating ghost), then drag
 * over a column and release. Native scrolling is only suppressed once a drag
 * is actually underway, so the board still scrolls normally otherwise. Phone
 * only; on the card body we stop the pointerdown so app-core's (dead-on-touch)
 * drag doesn't also fire.
 */
function useKanbanCardDrag(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let timer = 0
    let dragging = false
    let ghost: HTMLElement | null = null
    let card: HTMLElement | null = null
    let taskId: string | null = null
    let dragHost = captureMobileWorkspace()
    let dragGroup = getTasksSnapshot().groupBy
    let sourceCol: string | null = null
    let pointerId = -1
    let startX = 0
    let startY = 0
    let lastX = 0
    let lastY = 0
    let offsetX = 0
    let offsetY = 0
    let suppressClickUntil = 0
    let autoScrollRaf = 0

    const boardEl = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-kanban-column-id]')?.parentElement ?? null

    const clearHighlight = (except?: Element | null): void => {
      for (const c of document.querySelectorAll('.zn-kanban-drop-target')) {
        if (c !== except) c.classList.remove('zn-kanban-drop-target')
      }
    }

    const reset = (): void => {
      if (timer) {
        window.clearTimeout(timer)
        timer = 0
      }
      cancelAnimationFrame(autoScrollRaf)
      ghost?.remove()
      ghost = null
      if (card) card.style.opacity = ''
      clearHighlight()
      dragging = false
      card = null
      taskId = null
      sourceCol = null
      pointerId = -1
    }

    const startDrag = (): void => {
      if (!card) return
      dragging = true
      void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {})
      // Clone before dimming the source, or the ghost inherits the dim.
      const clone = card.cloneNode(true) as HTMLElement
      clone.querySelector('.zn-kanban-move')?.remove()
      clone.classList.add('zn-kanban-ghost')
      clone.style.width = `${card.offsetWidth}px`
      clone.style.pointerEvents = 'none'
      document.body.appendChild(clone)
      ghost = clone
      card.style.opacity = '0.3'
      moveGhost(lastX, lastY)
      autoScrollRaf = requestAnimationFrame(autoScroll)
    }

    const moveGhost = (x: number, y: number): void => {
      if (!ghost) return
      ghost.style.left = `${x - offsetX}px`
      ghost.style.top = `${y - offsetY}px`
    }

    const columnUnder = (x: number, y: number): HTMLElement | null => {
      const el = document.elementFromPoint(x, y)
      return el instanceof HTMLElement ? el.closest<HTMLElement>('[data-kanban-column-id]') : null
    }

    const highlight = (x: number, y: number): void => {
      const col = columnUnder(x, y)
      const id = col?.getAttribute('data-kanban-column-id') ?? null
      if (col && id && id !== sourceCol) {
        clearHighlight(col)
        col.classList.add('zn-kanban-drop-target')
      } else {
        clearHighlight()
      }
    }

    const autoScroll = (): void => {
      if (!dragging) return
      const b = boardEl()
      if (b) {
        const r = b.getBoundingClientRect()
        const edge = 44
        if (lastX < r.left + edge) b.scrollLeft -= 14
        else if (lastX > r.right - edge) b.scrollLeft += 14
      }
      autoScrollRaf = requestAnimationFrame(autoScroll)
    }

    const onPointerDown = (e: PointerEvent): void => {
      if (dragging) return
      const target = e.target as HTMLElement | null
      if (!target || typeof target.closest !== 'function') return
      const c = target.closest<HTMLElement>('[data-kanban-task-id]')
      if (!c) return
      // Leave interactive controls (checkbox, ↔ handle, links) to their own taps.
      if (target.closest('button, a, input, [role="checkbox"]')) return
      // Own the gesture — app-core's card drag can't function on touch.
      e.stopPropagation()
      card = c
      taskId = c.getAttribute('data-kanban-task-id')
      dragHost = captureMobileWorkspace()
      dragGroup = getTasksSnapshot().groupBy
      sourceCol =
        c.closest<HTMLElement>('[data-kanban-column-id]')?.getAttribute('data-kanban-column-id') ??
        null
      pointerId = e.pointerId
      startX = lastX = e.clientX
      startY = lastY = e.clientY
      const rect = c.getBoundingClientRect()
      offsetX = e.clientX - rect.left
      offsetY = e.clientY - rect.top
      timer = window.setTimeout(() => {
        timer = 0
        startDrag()
      }, 350)
    }

    const onPointerMove = (e: PointerEvent): void => {
      if (pointerId !== -1 && e.pointerId !== pointerId) return
      lastX = e.clientX
      lastY = e.clientY
      if (!dragging) {
        // A move before the long-press fires means the user is scrolling.
        if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
          window.clearTimeout(timer)
          timer = 0
          card = null
          taskId = null
          pointerId = -1
        }
        return
      }
      moveGhost(e.clientX, e.clientY)
      highlight(e.clientX, e.clientY)
    }

    const onPointerUp = (e: PointerEvent): void => {
      if (pointerId !== -1 && e.pointerId !== pointerId) return
      // Drop at the release point (a pointerup can land slightly off the last
      // move).
      lastX = e.clientX
      lastY = e.clientY
      if (dragging) {
        const col = columnUnder(lastX, lastY)?.getAttribute('data-kanban-column-id') ?? null
        if (col && col !== sourceCol && taskId) kanbanApplyMove(taskId, col, dragHost, dragGroup)
        suppressClickUntil = Date.now() + 400
      }
      reset()
    }

    // Only block native scroll once a drag is actually underway.
    const onTouchMove = (e: TouchEvent): void => {
      if (dragging) e.preventDefault()
    }
    // Swallow the click that a finger-lift after a drag would synthesize (it
    // would otherwise open the note).
    const onClick = (e: MouseEvent): void => {
      if (Date.now() < suppressClickUntil) {
        e.preventDefault()
        e.stopPropagation()
      }
    }

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointermove', onPointerMove, true)
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerUp, true)
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointermove', onPointerMove, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerUp, true)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('click', onClick, true)
      reset()
    }
  }, [])
}

interface KanbanMoveState {
  taskId: string
  groupBy: KanbanGroupBy
  host: ReturnType<typeof captureMobileWorkspace>
  targets: Array<{ id: string; label: string }>
}

function KanbanMoveSheet(): React.JSX.Element | null {
  const [state, setState] = useState<KanbanMoveState | null>(null)
  useEffect(() => {
    const onMove = (e: Event): void => {
      const detail = (e as CustomEvent<{ taskId?: string; currentCol?: string | null }>).detail
      const taskId = detail?.taskId
      if (!taskId) return
      const groupBy = getTasksSnapshot().groupBy
      if (groupBy === 'folder') return
      // With lanes on, each column is a header plus one cell per lane, all
      // carrying its id: offer each column once.
      const cols = [...document.querySelectorAll<HTMLElement>('[data-kanban-column-id]')]
        .map((el) => el.getAttribute('data-kanban-column-id'))
        .filter((id): id is string => !!id)
      const targets = [...new Set(cols)]
        .filter((id) => id !== detail?.currentCol)
        .map((id) => ({ id, label: kanbanColumnHeaderTitle(id) ?? kanbanColumnLabel(groupBy, id) }))
      if (targets.length === 0) return
      setState({ taskId, groupBy, targets, host: captureMobileWorkspace() })
    }
    window.addEventListener('zen:kanban-move', onMove)
    return () => window.removeEventListener('zen:kanban-move', onMove)
  }, [])

  if (!state) return null

  const pick = (columnId: string): void => {
    const id = state.taskId
    setState(null)
    kanbanApplyMove(id, columnId, state.host, state.groupBy)
  }

  return (
    <>
      <div
        className="zn-mobile-sheet-backdrop"
        onClick={() => setState(null)}
        role="presentation"
      />
      <div className="zn-mobile-sheet" role="menu" aria-label="Move task to column">
        <div className="zn-mobile-sheet-title">Move to…</div>
        <div className="zn-mobile-sheet-scroll">
          <div className="zn-mobile-sheet-group">
            {state.targets.map((t) => (
              <button
                key={t.id}
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => pick(t.id)}
              >
                <Icon d={ICONS.sidebar} />
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

/** Context-menu entries with no meaning on iOS, stripped wherever a menu
 *  opens (device-wide): there are no floating windows on iPadOS/iOS, and the
 *  bridge's revealNote does nothing here. */
const DEVICE_HIDDEN_MENU_ITEMS = new Set(['Open in Floating Window', 'Reveal in file manager'])

function useContextMenuCleanup(): void {
  useEffect(() => {
    let raf = 0
    const apply = (): void => {
      for (const menu of document.querySelectorAll<HTMLElement>('div[role="menu"]')) {
        for (const item of menu.querySelectorAll<HTMLElement>('button, [role="menuitem"]')) {
          if (DEVICE_HIDDEN_MENU_ITEMS.has((item.textContent ?? '').trim())) item.remove()
        }
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * Settings → Vault → Location grows the phone layout with a quick-switch list
 * and actions for creating or managing vaults. The wider iPad layout keeps a
 * compact Manage… entry point into the same canonical manager. Both are React
 * islands inside the location card, so app-core stays unchanged.
 */
const SETTINGS_VAULT_ACTION_CLASS =
  'shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800'

function openVaultManagerFromSettings(): void {
  setSettingsVisible(false)
  window.setTimeout(() => openMobileSheet('vaults'), 30)
}

function SettingsVaultManageButton(): React.JSX.Element {
  return (
    <button
      type="button"
      className={SETTINGS_VAULT_ACTION_CLASS}
      onClick={openVaultManagerFromSettings}
    >
      Manage…
    </button>
  )
}

function SettingsVaultQuickSwitch(): React.JSX.Element {
  const shell = useShellSnapshot()
  const currentName = shell.vault?.name ?? null
  const currentRoot = shell.vault?.root ?? ''
  const { mode: workspaceMode, remoteProfileId, remoteProfiles } = useWorkspaceSnapshot()
  const [entries, setEntries] = useState<MobileVaultEntry[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void listSwitchableVaults()
      .then((v) => alive && setEntries(v))
      .catch(() => {})
    void refreshRemoteProfiles()
    return () => {
      alive = false
    }
  }, [currentRoot])

  // Storage pref tracks the open tier through every switch path — including
  // external Files-app folders, whose friendly root varies by provider.
  const currentTier = workspaceMode === 'remote' ? 'remote' : getStoragePref()

  const run = (key: string, fn: () => Promise<unknown>): void => {
    setBusy(key)
    setError('')
    void fn()
      .catch((err) => setError(String((err as Error)?.message ?? err)))
      .finally(() => setBusy(null))
  }

  const hostOf = (baseUrl: string): string => baseUrl.replace(/^https?:\/\//, '')

  // One quiet list: name left, location right, a check on the current row —
  // the whole row is the tap target (Adib: the buttons-everywhere first cut
  // was "too busy"). Listing order is stable — switching must not reorder
  // rows under the user's finger; only the check moves.
  type Row = {
    key: string
    name: string
    loc: string
    current: boolean
    switchTo: () => Promise<unknown>
  }
  const rows: Row[] = [
    ...entries.map((e) => ({
      key: e.root,
      name: e.name,
      loc: e.tier === 'icloud' ? 'iCloud Drive' : e.tier === 'external' ? 'Files' : `On My ${deviceNoun()}`,
      current:
        currentTier === e.tier &&
        e.name === currentName &&
        (e.tier !== 'external' || e.root === currentExternalVaultRoot()),
      switchTo: () => openLocalVault(e.root)
    })),
    ...remoteProfiles.map((p) => {
      const host = hostOf(p.baseUrl)
      return {
        key: p.id,
        name: p.name.replace(` (${host})`, '').trim() || p.name,
        loc: host,
        current: workspaceMode === 'remote' && p.id === remoteProfileId,
        switchTo: () => connectRemoteProfile(p.id)
      }
    })
  ]

  return (
    <div className="zn-settings-vaults">
      {error && <div className="zn-settings-vaults-error">{error}</div>}
      {rows.length > 1 &&
        rows.map((row) => (
          <button
            key={row.key}
            type="button"
            className="zn-settings-vaults-row"
            disabled={row.current || busy !== null}
            onClick={() => run(row.key, row.switchTo)}
          >
            <span className="zn-truncate">{row.name}</span>
            <span className="zn-settings-vaults-loc">
              {busy === row.key ? 'Opening…' : row.loc}
            </span>
            <span className="zn-settings-vaults-check">{row.current ? '✓' : ''}</span>
          </button>
        ))}
      <div className="zn-settings-vaults-btns">
        <button
          type="button"
          className={SETTINGS_VAULT_ACTION_CLASS}
          disabled={busy !== null}
          onClick={() =>
            run('new', () => promptNewVault(currentTier === 'icloud' ? 'icloud' : 'local'))
          }
        >
          New Vault…
        </button>
        <button
          type="button"
          className={SETTINGS_VAULT_ACTION_CLASS}
          disabled={busy !== null}
          onClick={openVaultManagerFromSettings}
        >
          Manage…
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Home names the open vault, one tap from the switcher (zennotesandroid#143).
// The drawer's header does both, but only once the drawer is open, so someone
// who keeps a work and a personal vault could not tell which one they were in.
// A tablet keeps the sidebar's vault menu, so this is phone only.
// ---------------------------------------------------------------------------
function HomeVaultChip(): React.JSX.Element {
  const name = useBrowseSnapshot().vault?.name ?? 'ZenNotes'
  return (
    <button
      type="button"
      className="zn-home-vault-chip"
      aria-label={`Current vault: ${name}. Switch vault`}
      onClick={() => openMobileSheet('vaults')}
    >
      <span>{name}</span>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  )
}

function useHomeVaultChip(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const container = document.createElement('div')
    container.className = 'zn-home-vault-host'
    const root = ReactDOM.createRoot(container)
    root.render(<HomeVaultChip />)
    const sync = (): void => {
      const header = document.querySelector('[data-home-nav] header')
      if (header && container.parentElement !== header) header.appendChild(container)
    }
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root.unmount()
      container.remove()
    }
  }, [])
}

/**
 * The palette's way in on an iPad with no hardware keyboard: nothing else opens
 * it there, since a phone's circle and pull-down are phone-only. The styling is
 * core's SidebarFooterAction, so it reads as a peer of Help and Settings.
 */
function SidebarCommandsButton(): React.JSX.Element {
  return (
    <button
      type="button"
      title="Commands"
      className="inline-flex h-8 min-w-0 items-center overflow-hidden rounded-lg px-2.5 text-xs font-medium leading-none transition-colors whitespace-nowrap text-ink-500 hover:bg-paper-200/70 hover:text-ink-900"
      onClick={() => showCommandPalette()}
    >
      <span className="truncate">Commands</span>
    </button>
  )
}

function useSidebarCommandsEntry(): void {
  useEffect(() => {
    if (isPhoneWidth()) return
    const container = document.createElement('div')
    container.className = 'zn-sidebar-commands-host'
    const root = ReactDOM.createRoot(container)
    root.render(<SidebarCommandsButton />)
    const sync = (): void => {
      const slot = sidebarCommandsSlot(document)
      if (slot && container.parentElement !== slot) slot.appendChild(container)
    }
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root.unmount()
      container.remove()
    }
  }, [])
}

function useVaultSettingsRows(): void {
  useEffect(() => {
    const access = vaultSettingsAccessForLayout(isPhoneWidth())
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      const host = document.querySelector<HTMLElement>(
        '[data-settings-search-id="vault-location"]'
      )
      // Settings closed: keep the root alive but detached — remounting on
      // every open (or on every SettingsModal re-render that replaces the
      // host row, e.g. a vault switch) blanks and re-fetches the island,
      // which reads as the whole card blinking. Moving the same container
      // back in preserves the live React tree and its state.
      if (!host) return
      // contains, not parentElement: on a tablet the container lives in the
      // row's button group, and re-placing it on every mutation would fire
      // this observer again forever.
      if (container && host.contains(container)) return
      if (!container) {
        container = document.createElement('div')
        // The phone wrapper claims the full stacked row. On iPad, display:
        // contents makes the compact Manage button a peer of Change/Connect.
        container.className =
          access === 'quick-switch'
            ? 'zn-settings-vaults-host'
            : 'zn-settings-vaults-manage-host'
        root = ReactDOM.createRoot(container)
        root.render(
          access === 'quick-switch' ? (
            <SettingsVaultQuickSwitch />
          ) : (
            <SettingsVaultManageButton />
          )
        )
      }
      placeVaultSettingsIsland(host, container, access)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

// ---------------------------------------------------------------------------
// Settings → Appearance → Layout (#652). viewport.ts decides phone vs desktop
// from the hardware, and cannot see the cases where that is wrong: a tablet
// whose short side reads as a phone, or a tablet in a keyboard case that just
// wants the desktop layout. This row lets the user overrule it. It is mounted
// as a React island at the top of the Appearance section in BOTH layouts, so
// a tablet pushed to desktop can always find its way back. Applying reloads
// the page: every mobile hook samples the layout once at mount, and a reload
// is the one path that re-evaluates all of them consistently.
// ---------------------------------------------------------------------------

const LAYOUT_CHOICES: { mode: LayoutMode; label: string }[] = [
  { mode: 'auto', label: 'Automatic' },
  { mode: 'phone', label: 'Phone' },
  { mode: 'desktop', label: 'Desktop' }
]

// ---------------------------------------------------------------------------
// Settings → Appearance → Swipe gestures (zennotesandroid#24, ported for parity). Three slots — swipe left,
// swipe right, pull down — each mapped to one action. Phone layout only: the
// gesture hooks themselves are phone-gated.
// ---------------------------------------------------------------------------

const SWIPE_CHOICES: (dir: 'left' | 'right') => { value: SwipeAction; label: string }[] = (
  dir
) => [
  { value: 'note', label: dir === 'left' ? 'Next note' : 'Previous' },
  { value: 'browse', label: 'Browse' },
  { value: 'outline', label: 'Outline' },
  { value: 'off', label: 'Off' }
]

const PULL_CHOICES: { value: PullAction; label: string }[] = [
  { value: 'palette', label: 'Commands' },
  { value: 'search', label: 'Search' },
  { value: 'new', label: 'New note' },
  { value: 'off', label: 'Off' }
]

function GestureSeg<T extends string>({
  label,
  value,
  choices,
  onPick
}: {
  label: string
  value: T
  choices: { value: T; label: string }[]
  onPick: (next: T) => void
}): React.JSX.Element {
  return (
    <div className="zn-settings-gestures-row">
      <span>{label}</span>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label={label}>
        {choices.map((choice) => (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={value === choice.value}
            className={value === choice.value ? 'is-active' : ''}
            onClick={() => onPick(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function SettingsGesturesRow(): React.JSX.Element {
  const [prefs, setPrefs] = useState<GesturePrefs>(() => getGesturePrefs())
  const update = (patch: Partial<GesturePrefs>): void => {
    const next = { ...prefs, ...patch }
    setGesturePrefs(next)
    setPrefs(next)
  }
  return (
    <div className="zn-settings-layout zn-settings-gestures">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Swipe gestures</div>
        <div className="zn-settings-layout-desc">
          One-handed shortcuts over an open note. A quick flick left or right,
          or a pull down from the top of the note. Swiping in from the left
          screen edge always opens Browse.
        </div>
      </div>
      <div className="zn-settings-gestures-rows">
        <GestureSeg
          label="Swipe left"
          value={prefs.swipeLeft}
          choices={SWIPE_CHOICES('left')}
          onPick={(swipeLeft) => update({ swipeLeft })}
        />
        <GestureSeg
          label="Swipe right"
          value={prefs.swipeRight}
          choices={SWIPE_CHOICES('right')}
          onPick={(swipeRight) => update({ swipeRight })}
        />
        <GestureSeg
          label="Pull down"
          value={prefs.pullDown}
          choices={PULL_CHOICES}
          onPick={(pullDown) => update({ pullDown })}
        />
      </div>
    </div>
  )
}

function SettingsLayoutRow(): React.JSX.Element {
  const [mode, setMode] = useState<LayoutMode>(() => getLayoutMode())
  const showing = isPhoneWidth() ? 'phone' : 'desktop'
  const choose = (next: LayoutMode): void => {
    if (next === mode) return
    setLayoutMode(next)
    setMode(next)
    // Let the pressed state paint before the page goes away.
    window.setTimeout(() => window.location.reload(), 150)
  }
  return (
    <div className="zn-settings-layout">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Layout</div>
        <div className="zn-settings-layout-desc">
          {mode === 'auto'
            ? `Automatic picks the ${showing} layout for this screen. Choose Desktop for a tablet with a keyboard, or Phone for the one-handed shell. Changing it reloads the app.`
            : 'Automatic lets the screen size decide. Changing it reloads the app.'}
        </div>
      </div>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label="Layout">
        {LAYOUT_CHOICES.map((choice) => (
          <button
            key={choice.mode}
            type="button"
            role="radio"
            aria-checked={mode === choice.mode}
            className={mode === choice.mode ? 'is-active' : ''}
            onClick={() => choose(choice.mode)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const START_SCREEN_CHOICES: Array<{ value: StartScreen; label: string }> = [
  { value: 'last', label: 'Where I left off' },
  { value: 'home', label: 'Home' }
]

/**
 * Settings → Appearance → Start screen (island beside Layout / Swipe
 * gestures, phones only — the landing logic is usePhoneLayoutBoot's). A
 * user asked for Home instead of the last note after quitting the app.
 */
function SettingsStartScreenRow(): React.JSX.Element {
  const [value, setValue] = useState<StartScreen>(() => getStartScreen())
  const choose = (next: StartScreen): void => {
    setStartScreen(next)
    setValue(next)
  }
  return (
    <div className="zn-settings-layout">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Start screen</div>
        <div className="zn-settings-layout-desc">
          {value === 'home'
            ? 'Opening the app lands on Home. Switching to another app and back keeps your place.'
            : 'Opening the app returns to the note or view you left. Choose Home to start fresh every time.'}
        </div>
      </div>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label="Start screen">
        {START_SCREEN_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={value === choice.value}
            className={value === choice.value ? 'is-active' : ''}
            onClick={() => choose(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function useLayoutSettingsRow(): void {
  useEffect(() => {
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      // Anchor on the Theme card (the block carrying the theme-family search
      // target, walked up to the Appearance content's direct child) so the
      // island sits above it as a card of its own. Same keep-alive discipline
      // as the vault island: the container moves, the React tree survives.
      const family = document.querySelector<HTMLElement>(
        '[data-settings-search-id="theme-family"]'
      )
      let anchor: HTMLElement | null = family
      while (
        anchor &&
        !(anchor.parentElement?.className ?? '').split(/\s+/).includes('space-y-6')
      ) {
        anchor = anchor.parentElement
      }
      const parent = anchor?.parentElement
      if (!anchor || !parent) {
        // Category switched away: the content column is reused across panes,
        // so a sibling island left in place bleeds into the next pane (seen
        // as the Layout card rendering inside About). Detach — the React
        // root stays alive on the detached container, same keep-alive
        // discipline as above.
        container?.remove()
        return
      }
      if (container?.parentElement === parent && container.nextElementSibling === anchor) return
      if (!container) {
        container = document.createElement('div')
        container.className = 'zn-settings-layout-host'
        root = ReactDOM.createRoot(container)
        root.render(
          <>
            <SettingsLayoutRow />
            {isPhoneWidth() && <SettingsStartScreenRow />}
            {isPhoneWidth() && <SettingsGesturesRow />}
          </>
        )
      }
      parent.insertBefore(container, anchor)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

/**
 * Settings → Cloud → Sync in the background (island under the linked-vault
 * card, on every width: the iPad leaves the app the same way). What the
 * setting does is bridge/background-sync.ts's.
 */
function SettingsBackgroundSyncRow(): React.JSX.Element {
  const [enabled, setEnabled] = useState(() => backgroundSyncEnabled())
  const choose = (next: boolean): void => {
    setBackgroundSyncEnabled(next)
    setEnabled(next)
  }
  return (
    <div className="zn-settings-layout">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Sync in the background</div>
        <div className="zn-settings-layout-desc">
          {enabled
            ? 'When you leave ZenNotes, it keeps going for a few seconds to send your latest changes. iOS pauses it after that, so changes from your other devices arrive when you open it again.'
            : 'Leaving ZenNotes stops syncing at once. Anything not sent yet goes up when you open it again.'}
        </div>
      </div>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label="Sync in the background">
        {BACKGROUND_SYNC_CHOICES.map((choice) => (
          <button
            key={choice.label}
            type="button"
            role="radio"
            aria-checked={enabled === choice.value}
            className={enabled === choice.value ? 'is-active' : ''}
            onClick={() => choose(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const BACKGROUND_SYNC_CHOICES: Array<{ value: boolean; label: string }> = [
  { value: true, label: 'On' },
  { value: false, label: 'Off' }
]

function useCloudSettingsRow(): void {
  useEffect(() => {
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      // Anchor on the vault card (app-core's cloud-vault section, walked up
      // to the Cloud page's direct child) and sit right below it, with the
      // keep-alive discipline of the Layout island: the container moves or
      // detaches, the React tree survives.
      const vaultCard = document.querySelector<HTMLElement>(
        '[data-settings-search-id="cloud-vault"]'
      )
      let anchor: HTMLElement | null = vaultCard
      while (
        anchor &&
        !(anchor.parentElement?.className ?? '').split(/\s+/).includes('space-y-6')
      ) {
        anchor = anchor.parentElement
      }
      const parent = anchor?.parentElement
      if (!anchor || !parent) {
        container?.remove()
        return
      }
      if (container?.parentElement === parent && container.previousElementSibling === anchor) return
      if (!container) {
        container = document.createElement('div')
        container.className = 'zn-settings-layout-host'
        root = ReactDOM.createRoot(container)
        root.render(<SettingsBackgroundSyncRow />)
      }
      parent.insertBefore(container, anchor.nextSibling)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

// ---------------------------------------------------------------------------
// Settings → About → GitHub links (Discord feedback, 2026-08-20: "About
// section has no link to Github"). App-core's About pane links only to
// lumarylabs.com; the project repo and the iOS issue tracker — where this
// shell's bug reports actually go — are nowhere to be found. Mounted as a
// React island above the "Built by" block, in both layouts. Capacitor opens
// external hosts in the system browser, same as the existing lumarylabs.com
// anchors.
// ---------------------------------------------------------------------------

function SettingsGitHubLinks(): React.JSX.Element {
  return (
    <div className="zn-settings-github">
      <span className="zn-settings-github-label">Open source</span>
      <a
        href="https://github.com/ZenNotes/zennotes"
        target="_blank"
        rel="noreferrer"
      >
        ZenNotes on GitHub
      </a>
      <a
        href="https://github.com/ZenNotes/zennotesios/issues"
        target="_blank"
        rel="noreferrer"
      >
        Report an iPhone issue
      </a>
    </div>
  )
}

function useAboutGitHubLinks(): void {
  useEffect(() => {
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      // Anchor on the "Built by" block (the About pane's one search target);
      // same keep-alive discipline as the vault and layout islands.
      const builtBy = document.querySelector<HTMLElement>(
        '[data-settings-search-id="lumary-labs"]'
      )
      const parent = builtBy?.parentElement
      if (!builtBy || !parent) {
        // Detach when About isn't showing so the island can't bleed into
        // another pane (the content column is reused across categories).
        container?.remove()
        return
      }
      if (container?.parentElement === parent && container.nextElementSibling === builtBy) return
      if (!container) {
        container = document.createElement('div')
        container.className = 'zn-settings-github-host'
        root = ReactDOM.createRoot(container)
        root.render(<SettingsGitHubLinks />)
      }
      parent.insertBefore(container, builtBy)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

/**
 * Long-press, swipe-left actions and swipe-right pin on app-core's note rows
 * (Home, Quick Notes, Tags, Archive, Trash) — the drawer rows' gestures
 * everywhere a note is listed (note-row-gestures.ts).
 */
function useNoteRowGestures(): void {
  useEffect(() => installNoteRowGestures(), [])
}

/** Caret stays above the keyboard's formatting toolbar (editor-keyboard-scroll.ts). */
function useEditorKeyboardScroll(): void {
  useEffect(() => installEditorKeyboardScroll(), [])
}

/** iOS autocorrect / predictive text in the note body (editor-native-typing.ts). */
function useEditorNativeTyping(): void {
  useEffect(() => installEditorNativeTyping(), [])
}

function MobileShellRoot(): React.JSX.Element {
  usePhoneLayoutBoot()
  useDrawerAutoClose()
  useSettingsMobilizer()
  useWikilinkTapNavigation()
  useBreadcrumbDrawerNav()
  useLongPressContextMenu()
  useNoteRowGestures()
  useEditorKeyboardScroll()
  useEditorNativeTyping()
  usePlaceholderCleanup()
  useTagsEmptyStateHint()
  useEdgeSwipeDrawer()
  useNoteSwipeGestures()
  usePullDownAction()
  usePinchFontSize()
  useRightPanelCloseButton()
  useCalendarWeekMode()
  useDesktopCommandCleanup()
  useMobilePaletteCancel()
  useHeaderBackButton()
  useContextMenuCleanup()
  useKanbanMoveHandles()
  useKanbanCardDrag()
  useYouTubeLiteEmbeds()
  useVaultSettingsRows()
  useHomeVaultChip()
  useSidebarCommandsEntry()
  useLayoutSettingsRow()
  useCloudSettingsRow()
  useAboutGitHubLinks()
  useAtlasTouchGestures()
  const sheet = useMobileSheet()
  return (
    <>
      <MobileNav />
      <MobileDrawer />
      <NoteActionSheet />
      {sheet === 'vaults' && <VaultsSheet onClose={closeMobileSheet} />}
      <MobileEditorToolbar />
      <KanbanMoveSheet />
    </>
  )
}

/**
 * The shell's hooks sample isPhoneWidth() once, when their effects run — so
 * an iPad window crossing the phone-layout boundary (Split View, Stage
 * Manager) must not leave them wired for the old mode. The key remounts the
 * whole tree on a classification change and every hook re-wires for the
 * layout it's actually in. Phones never remount: their classification is
 * screen-based and can't change.
 */
function MobileShellGate(): React.JSX.Element {
  const [isPhone, setIsPhone] = React.useState(isPhoneWidth)
  React.useEffect(() => watchPhoneClass(setIsPhone), [])
  return <MobileShellRoot key={isPhone ? 'phone' : 'tablet'} />
}

export function mountMobileShell(): void {
  document.documentElement.classList.add('zn-mobile')
  installReadOpenGuard()
  installPaletteHiddenRowGuard()
  // Pin state loads async from native Preferences; the drawer re-renders via
  // the pins subscription when it lands.
  void loadPins()
  const host = document.createElement('div')
  host.id = 'zn-mobile-shell'
  document.body.appendChild(host)
  ReactDOM.createRoot(host).render(
    <React.StrictMode>
      <MobileShellGate />
    </React.StrictMode>
  )
}
