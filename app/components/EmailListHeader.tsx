// Copyright (c) 2026 Cloudflare, Inc.
// SPDX-License-Identifier: Apache-2.0
// Modified by Aaron Ruan.

import { m } from "shared/paraglide/messages.js";
import { getBatchEmailDeleteLabel, getFolderDisplayName } from "shared/folders";

import { Button, Checkbox, DropdownMenu, Tooltip } from "@cloudflare/kumo";
import {
  ArrowsClockwiseIcon,
  CheckSquareIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  FolderSimpleIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { Folder } from "~/types";

interface EmailListHeaderProps {
  folder?: string;
  folderName: string;
  totalCount: number;
  visibleCount: number;
  isSelectionMode: boolean;
  isRefreshing: boolean;
  isPageTransitioning: boolean;
  selectedCount: number;
  allVisibleSelected: boolean;
  someVisibleSelected: boolean;
  markAsRead: boolean;
  isPending: boolean;
  moveToFolders: Folder[];
  selectModeButtonRef: RefObject<HTMLButtonElement | null>;
  onRefresh: () => void;
  onEnterSelectionMode: () => void;
  onExitSelectionMode: () => void;
  onToggleSelectAll: () => void;
  onMove: (folderId: string) => void;
  onMarkRead: (read: boolean) => void;
  onDelete: () => void;
}

const DISABLED_TOOLBAR_BTN_CLASSES =
  "aria-disabled:cursor-not-allowed aria-disabled:text-kumo-subtle aria-disabled:hover:bg-transparent";

export default function EmailListHeader({
  folder,
  folderName,
  totalCount,
  visibleCount,
  isSelectionMode,
  isRefreshing,
  isPageTransitioning,
  selectedCount,
  allVisibleSelected,
  someVisibleSelected,
  markAsRead,
  isPending,
  moveToFolders,
  selectModeButtonRef,
  onRefresh,
  onEnterSelectionMode,
  onExitSelectionMode,
  onToggleSelectAll,
  onMove,
  onMarkRead,
  onDelete,
}: EmailListHeaderProps) {
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const isActionDisabled = selectedCount === 0 || isPending;
  const isMoveDisabled = isActionDisabled || moveToFolders.length === 0;
  const isMoveMenuOpen = isSelectionMode && !isMoveDisabled && moveMenuOpen;
  const deleteLabel = getBatchEmailDeleteLabel(folder, Math.max(selectedCount, 1));
  const markReadLabel = markAsRead ? m.mark_as_read() : m.mark_as_unread();

  // Roving-tabindex fallback for horizontal toolbar when native focusgroup is unavailable.
  useEffect(() => {
    if (!isSelectionMode) return;
    const bar = toolbarRef.current;
    if (!bar || typeof HTMLElement === "undefined" || "focusGroup" in HTMLElement.prototype) return;

    const getItems = () => Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));
    const items = getItems();
    items.forEach((button, index) => {
      button.tabIndex = index === 0 ? 0 : -1;
    });

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement)) return;
      const currentItems = getItems();
      if (!currentItems.includes(target)) return;
      currentItems.forEach((button) => {
        button.tabIndex = button === target ? 0 : -1;
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const currentItems = getItems();
      const activeIndex = currentItems.indexOf(document.activeElement as HTMLButtonElement);
      if (activeIndex < 0) return;

      const isRtl = getComputedStyle(bar).direction === "rtl";
      let nextIndex = -1;
      if (event.key === "ArrowRight") {
        nextIndex = (activeIndex + (isRtl ? -1 : 1) + currentItems.length) % currentItems.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (activeIndex + (isRtl ? 1 : -1) + currentItems.length) % currentItems.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = currentItems.length - 1;
      }

      if (nextIndex >= 0) {
        event.preventDefault();
        currentItems[nextIndex]?.focus();
      }
    };

    bar.addEventListener("focusin", handleFocusIn);
    bar.addEventListener("keydown", handleKeyDown);
    return () => {
      bar.removeEventListener("focusin", handleFocusIn);
      bar.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSelectionMode]);

  return (
    <div className="border-kumo-line flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4 md:px-5">
      <div className="flex min-w-0 items-center gap-3">
        {isSelectionMode && (
          <Checkbox
            checked={allVisibleSelected}
            indeterminate={someVisibleSelected && !allVisibleSelected}
            onCheckedChange={onToggleSelectAll}
            disabled={visibleCount === 0 || isPending || isPageTransitioning}
            aria-label={allVisibleSelected ? m.deselect_all() : m.select_all()}
          />
        )}
        <h1 className="text-kumo-default min-w-0 truncate text-lg font-semibold">{folderName}</h1>
      </div>

      {isSelectionMode ? (
        <div className="flex shrink-0 items-center gap-1">
          {selectedCount > 0 && (
            <span className="text-kumo-subtle mr-1 text-sm tabular-nums">
              {m.selected_count({ count: selectedCount })}
            </span>
          )}
          <div
            ref={toolbarRef}
            role="toolbar"
            aria-label={m.batch_actions()}
            {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
            className="flex items-center gap-1"
          >
            <DropdownMenu
              open={isMoveMenuOpen}
              onOpenChange={(open) => {
                if (isMoveDisabled) {
                  setMoveMenuOpen(false);
                  return;
                }
                setMoveMenuOpen(open);
              }}
            >
              <Tooltip
                content={m.move_folder()}
                side="bottom"
                render={
                  <DropdownMenu.Trigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        shape="square"
                        size="sm"
                        icon={<FolderSimpleIcon size={18} aria-hidden="true" />}
                        aria-label={m.move_folder()}
                        aria-disabled={isMoveDisabled}
                        className={DISABLED_TOOLBAR_BTN_CLASSES}
                      />
                    }
                  />
                }
              />
              <DropdownMenu.Content side="bottom" align="end">
                <DropdownMenu.Group>
                  <DropdownMenu.Label>{m.move_to()}</DropdownMenu.Label>
                  <DropdownMenu.Separator />
                  {moveToFolders.map((targetFolder) => (
                    <DropdownMenu.Item
                      key={targetFolder.id}
                      onClick={() => {
                        setMoveMenuOpen(false);
                        onMove(targetFolder.id);
                      }}
                    >
                      {getFolderDisplayName(targetFolder.id, targetFolder.name)}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Group>
              </DropdownMenu.Content>
            </DropdownMenu>

            <Tooltip
              content={markReadLabel}
              side="bottom"
              render={
                <Button
                  type="button"
                  variant="ghost"
                  shape="square"
                  size="sm"
                  icon={
                    markAsRead ? (
                      <EnvelopeOpenIcon size={18} aria-hidden="true" />
                    ) : (
                      <EnvelopeSimpleIcon size={18} aria-hidden="true" />
                    )
                  }
                  onClick={() => {
                    if (!isActionDisabled) onMarkRead(markAsRead);
                  }}
                  aria-label={markReadLabel}
                  aria-disabled={isActionDisabled}
                  className={DISABLED_TOOLBAR_BTN_CLASSES}
                />
              }
            />

            <Tooltip
              content={deleteLabel}
              side="bottom"
              render={
                <Button
                  type="button"
                  variant="ghost"
                  shape="square"
                  size="sm"
                  icon={<TrashIcon size={18} aria-hidden="true" />}
                  onClick={() => {
                    if (!isActionDisabled) onDelete();
                  }}
                  aria-label={deleteLabel}
                  aria-disabled={isActionDisabled}
                  className={DISABLED_TOOLBAR_BTN_CLASSES}
                />
              }
            />

            <span role="separator" aria-orientation="vertical" className="border-kumo-line mx-0.5 h-5 border-l" />

            <Tooltip
              content={m.exit_selection_mode()}
              side="bottom"
              render={
                <Button
                  type="button"
                  variant="ghost"
                  shape="square"
                  size="sm"
                  icon={<XIcon size={18} aria-hidden="true" />}
                  onClick={() => {
                    setMoveMenuOpen(false);
                    onExitSelectionMode();
                  }}
                  aria-label={m.exit_selection_mode()}
                />
              }
            />
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          {totalCount > 0 && (
            <span className="text-kumo-subtle mr-2 hidden text-sm sm:inline">
              {m.conversations_count({ count: totalCount })}
            </span>
          )}
          <Tooltip
            content={m.select_emails()}
            side="bottom"
            render={
              <Button
                ref={selectModeButtonRef}
                type="button"
                variant="ghost"
                shape="square"
                size="sm"
                icon={<CheckSquareIcon size={18} aria-hidden="true" />}
                onClick={onEnterSelectionMode}
                disabled={visibleCount === 0}
                aria-label={m.select_emails()}
              />
            }
          />
          <Tooltip
            content={isRefreshing ? m.refreshing() : m.refresh()}
            side="bottom"
            render={
              <Button
                type="button"
                variant="ghost"
                shape="square"
                size="sm"
                icon={
                  <ArrowsClockwiseIcon size={18} aria-hidden="true" className={isRefreshing ? "animate-spin" : ""} />
                }
                onClick={onRefresh}
                disabled={isRefreshing}
                aria-label={m.refresh()}
              />
            }
          />
        </div>
      )}
    </div>
  );
}
