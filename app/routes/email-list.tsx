// Copyright (c) 2026 Cloudflare, Inc.
// SPDX-License-Identifier: Apache-2.0
// Modified by Aaron Ruan.

import { m } from "shared/paraglide/messages.js";

import { Button, Tooltip, useKumoToastManager } from "@cloudflare/kumo";
import {
  ArchiveIcon,
  ArrowBendUpLeftIcon,
  CheckIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  FileIcon,
  ListStarIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  StarIcon,
  ShieldWarningIcon,
  TrashIcon,
  TrayIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";
import {
  Folders,
  getBatchEmailDeleteConfirmation,
  getBatchEmailDeleteLabel,
  getFolderDisplayName,
  getEmailDeleteLabel,
  getEmailDeleteConfirmation,
} from "shared/folders";
import { formatListDate } from "shared/dates";
import EmailListHeader from "~/components/EmailListHeader";
import MailPagination from "~/components/MailPagination";
import MailboxSplitView from "~/components/MailboxSplitView";
import { getSnippetText } from "~/lib/utils";
import { useBatchEmails, useDeleteEmail, useEmails, useMarkThreadRead, useUpdateEmail } from "~/queries/emails";
import { useFolders } from "~/queries/folders";
import { queryKeys } from "~/queries/keys";
import { ApiError } from "~/services/api";
import { useConfirmation } from "~/hooks/useConfirmation";
import { useComposeStore } from "~/hooks/useComposeStore";
import { useUIStore } from "~/hooks/useUIStore";
import type { Email } from "~/types";

const PAGE_SIZE = 25;

// Thread-aware helper
function hasUnread(email: Email): boolean {
  if (email.thread_unread_count !== undefined) {
    return email.thread_unread_count > 0;
  }
  return !email.read;
}

const getFolderEmptyStates = (): Record<
  string,
  {
    icon: React.ReactNode;
    title: string;
    description: string;
    showCompose?: boolean;
  }
> => ({
  [Folders.INBOX]: {
    icon: <TrayIcon size={48} weight="thin" className="text-kumo-subtle" />,
    title: m.empty_inbox(),
    description: m.empty_inbox_help(),
    showCompose: true,
  },
  [Folders.SENT]: {
    icon: <PaperPlaneTiltIcon size={48} weight="thin" className="text-kumo-subtle" />,
    title: m.empty_sent(),
    description: m.empty_sent_help(),
    showCompose: true,
  },
  [Folders.DRAFT]: {
    icon: <FileIcon size={48} weight="thin" className="text-kumo-subtle" />,
    title: m.empty_drafts(),
    description: m.empty_drafts_help(),
    showCompose: true,
  },
  [Folders.ARCHIVE]: {
    icon: <ArchiveIcon size={48} weight="thin" className="text-kumo-subtle" />,
    title: m.empty_archive(),
    description: m.empty_archive_help(),
  },
  [Folders.SPAM]: {
    icon: <ShieldWarningIcon size={48} weight="thin" className="text-kumo-subtle" />,
    title: m.empty_spam(),
    description: m.empty_spam_help(),
  },
  [Folders.TRASH]: {
    icon: <TrashIcon size={48} weight="thin" className="text-kumo-subtle" />,
    title: m.empty_trash(),
    description: m.empty_trash_help(),
  },
});

function EmailListSkeleton() {
  return (
    <div className="animate-pulse space-y-1 p-2">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 p-3">
          <div className="bg-kumo-fill size-4 rounded" />
          <div className="bg-kumo-fill size-5 rounded" />
          <div className="flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <div className="bg-kumo-fill h-3 w-24 rounded" />
              <div className="bg-kumo-fill h-3 w-4 rounded" />
              <div className="bg-kumo-fill h-3 flex-1 rounded" />
              <div className="bg-kumo-fill h-3 w-12 rounded" />
            </div>
            <div className="bg-kumo-fill h-2.5 w-3/4 rounded" />
            <div className="bg-kumo-fill h-2.5 w-full rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

function FolderEmptyState({ folder, onCompose }: { folder?: string; onCompose: () => void }) {
  const config = (folder && getFolderEmptyStates()[folder]) || {
    icon: <EnvelopeSimpleIcon size={48} weight="thin" className="text-kumo-subtle" />,
    title: m.empty_folder(),
    description: m.empty_folder_help(),
  };

  return (
    <div className="flex flex-col items-center justify-center px-6 py-24 text-center">
      <div className="mb-4">{config.icon}</div>
      <h3 className="text-kumo-default mb-1.5 text-base font-semibold">{config.title}</h3>
      <p className="text-kumo-subtle mb-5 max-w-xs text-sm">{config.description}</p>
      {"showCompose" in config && config.showCompose && (
        <Button variant="primary" size="sm" icon={<PencilSimpleIcon size={16} />} onClick={onCompose}>
          {m.compose()}
        </Button>
      )}
    </div>
  );
}

export default function EmailListRoute() {
  const { mailboxId, folder } = useParams<{
    mailboxId: string;
    folder: string;
  }>();
  const { selectedEmailId, selectEmail, closePanel, startCompose } = useUIStore();
  const { confirm, confirmationDialog } = useConfirmation();
  const [page, setPage] = useState(1);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedEntries, setSelectedEntries] = useState<Map<string, { hasUnread: boolean }>>(() => new Map());
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const lastToggledIdRef = useRef<string | null>(null);
  const selectModeButtonRef = useRef<HTMLButtonElement>(null);
  const toastManager = useKumoToastManager();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const requestedEmailId = searchParams.get("email");

  const queryClient = useQueryClient();
  const updateEmail = useUpdateEmail();
  const markThreadRead = useMarkThreadRead();
  const deleteEmail = useDeleteEmail();
  const batchEmails = useBatchEmails();

  const params = useMemo(
    () => ({
      folder: folder || "",
      page: String(page),
      limit: String(PAGE_SIZE),
    }),
    [folder, page],
  );

  const {
    data: emailData,
    isFetching: isRefreshing,
    isPlaceholderData,
  } = useEmails(mailboxId, params, { refetchInterval: 30_000 });

  const emails = useMemo(() => emailData?.emails ?? [], [emailData?.emails]);
  const totalCount = emailData?.totalCount ?? 0;

  const { data: folders = [] } = useFolders(mailboxId);

  const folderName = useMemo(() => {
    const found = folders.find((f) => f.id === folder);
    return folder ? getFolderDisplayName(folder, found?.name) : m.inbox();
  }, [folders, folder]);

  const moveToFolders = useMemo(() => folders.filter((f) => f.id !== folder), [folders, folder]);

  const isPanelOpen = selectedEmailId !== null;
  const selectionActive = isSelectionMode && (emails.length > 0 || isRefreshing || selectedEntries.size > 0);

  const exitSelectionMode = useCallback((restoreFocus = false) => {
    setIsSelectionMode(false);
    setSelectedEntries(new Map());
    lastToggledIdRef.current = null;
    if (restoreFocus) {
      requestAnimationFrame(() => selectModeButtonRef.current?.focus());
    }
  }, []);

  // Track folder identity to detect folder changes vs page changes
  const prevFolderRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const folderChanged = prevFolderRef.current !== `${mailboxId}/${folder}`;
    prevFolderRef.current = `${mailboxId}/${folder}`;

    if (folderChanged) {
      closePanel();
      setPage(1);
      exitSelectionMode();
    }
  }, [mailboxId, folder, closePanel, exitSelectionMode]);

  useEffect(() => {
    if (requestedEmailId) selectEmail(requestedEmailId);
  }, [requestedEmailId, location.key, mailboxId, folder, selectEmail]);

  useEffect(() => {
    if (!selectionActive) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      exitSelectionMode(true);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectionActive, exitSelectionMode]);

  const handlePageChange = useCallback((nextPage: number) => {
    setPage(nextPage);
    lastToggledIdRef.current = null;
  }, []);

  const handleRefresh = useCallback(() => {
    if (mailboxId) {
      queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
      queryClient.invalidateQueries({
        queryKey: queryKeys.folders.list(mailboxId),
      });
    }
  }, [mailboxId, queryClient]);

  const toggleStar = (e: React.MouseEvent, email: Email) => {
    e.preventDefault();
    e.stopPropagation();
    if (mailboxId)
      updateEmail.mutate({
        mailboxId,
        id: email.id,
        data: { starred: !email.starred },
      });
  };

  const handleDelete = async (e: React.MouseEvent, email: Email) => {
    const emailId = email.id;
    e.preventDefault();
    e.stopPropagation();
    if (mailboxId) {
      const composer = useComposeStore
        .getState()
        .sessions.find((session) => session.mailboxId === mailboxId && session.draftId === emailId);
      if (composer) {
        useComposeStore.getState().restore(composer.id);
        toastManager.add({ title: m.discard_in_composer() });
        return;
      }
      const confirmed = await confirm({
        title: getEmailDeleteLabel(email.folder_id),
        description: getEmailDeleteConfirmation(email.folder_id),
        confirmLabel: getEmailDeleteLabel(email.folder_id),
      });
      if (!confirmed) return;
      deleteEmail.mutate({ mailboxId, id: emailId });
      if (selectedEmailId === emailId) closePanel();
      if (emails.length <= 1 && page > 1) setPage(page - 1);
    }
  };

  const emailsById = useMemo(() => new Map(emails.map((email) => [email.id, email])), [emails]);
  const selectedCount = selectedEntries.size;
  const visibleSelectedCount = useMemo(
    () => emails.reduce((count, email) => count + (selectedEntries.has(email.id) ? 1 : 0), 0),
    [emails, selectedEntries],
  );
  const allVisibleSelected = !isPlaceholderData && emails.length > 0 && visibleSelectedCount === emails.length;
  const someVisibleSelected = !isPlaceholderData && visibleSelectedCount > 0;
  const markSelectedAsRead = useMemo(() => {
    if (selectedEntries.size === 0) return true;
    for (const [id, entry] of selectedEntries) {
      const liveEmail = emailsById.get(id);
      if (liveEmail ? hasUnread(liveEmail) : entry.hasUnread) {
        return true;
      }
    }
    return false;
  }, [selectedEntries, emailsById]);

  const toggleEmailSelection = (email: Email, shiftKey = false) => {
    if (isPlaceholderData) return;
    setSelectedEntries((prev) => {
      const next = new Map(prev);
      if (shiftKey && lastToggledIdRef.current && lastToggledIdRef.current !== email.id) {
        const startIdx = emails.findIndex((item) => item.id === lastToggledIdRef.current);
        const endIdx = emails.findIndex((item) => item.id === email.id);
        if (startIdx >= 0 && endIdx >= 0) {
          const shouldSelect = !prev.has(email.id);
          const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let idx = from; idx <= to; idx++) {
            const item = emails[idx];
            if (shouldSelect) next.set(item.id, { hasUnread: hasUnread(item) });
            else next.delete(item.id);
          }
          return next;
        }
      }
      if (next.has(email.id)) next.delete(email.id);
      else next.set(email.id, { hasUnread: hasUnread(email) });
      return next;
    });
    lastToggledIdRef.current = email.id;
  };

  const handleToggleSelectAll = () => {
    if (isPlaceholderData) return;
    setSelectedEntries((prev) => {
      const next = new Map(prev);
      if (allVisibleSelected) {
        for (const email of emails) {
          next.delete(email.id);
        }
      } else {
        for (const email of emails) {
          next.set(email.id, { hasUnread: hasUnread(email) });
        }
      }
      return next;
    });
    lastToggledIdRef.current = null;
  };

  const partitionOpenDrafts = (targetIds: string[]) => {
    if (!mailboxId) return { actionableIds: [], openComposers: [] };
    const sessions = useComposeStore
      .getState()
      .sessions.filter(
        (session) => session.mailboxId === mailboxId && session.draftId && targetIds.includes(session.draftId),
      );
    const openDraftIds = new Set(sessions.map((session) => session.draftId as string));
    return {
      actionableIds: targetIds.filter((id) => !openDraftIds.has(id)),
      openComposers: sessions,
    };
  };

  const handleBatchMove = async (targetFolderId: string) => {
    if (!mailboxId || selectedCount === 0 || batchEmails.isPending) return;
    const { actionableIds, openComposers } = partitionOpenDrafts([...selectedEntries.keys()]);
    if (openComposers.length > 0) {
      useComposeStore.getState().restore(openComposers[0].id);
      toastManager.add({ title: m.close_before_move() });
    }
    if (actionableIds.length === 0) return;

    try {
      await batchEmails.mutateAsync({
        mailboxId,
        payload: { action: "move", ids: actionableIds, folderId: targetFolderId },
      });
      if (selectedEmailId && actionableIds.includes(selectedEmailId)) closePanel();
      const maxPage = Math.max(1, Math.ceil(Math.max(0, totalCount - actionableIds.length) / PAGE_SIZE));
      if (page > maxPage) setPage(maxPage);
      const targetFolder = folders.find((f) => f.id === targetFolderId);
      setStatusAnnouncement(
        m.batch_moved({
          conversations: m.conversations_count({ count: actionableIds.length }),
          folder: getFolderDisplayName(targetFolderId, targetFolder?.name),
        }),
      );
      exitSelectionMode(true);
    } catch (error) {
      toastManager.add({
        title: error instanceof ApiError ? error.message : m.error_unexpected(),
        variant: "error",
      });
    }
  };

  const handleBatchMarkRead = async (read: boolean) => {
    if (!mailboxId || selectedCount === 0 || batchEmails.isPending) return;
    const ids = [...selectedEntries.keys()];
    try {
      await batchEmails.mutateAsync({
        mailboxId,
        payload: { action: "mark_read", ids, read },
      });
      const conversations = m.conversations_count({ count: ids.length });
      setStatusAnnouncement(read ? m.batch_marked_read({ conversations }) : m.batch_marked_unread({ conversations }));
      exitSelectionMode(true);
    } catch (error) {
      toastManager.add({
        title: error instanceof ApiError ? error.message : m.error_unexpected(),
        variant: "error",
      });
    }
  };

  const handleBatchDelete = async () => {
    if (!mailboxId || selectedCount === 0 || batchEmails.isPending) return;
    const { actionableIds, openComposers } = partitionOpenDrafts([...selectedEntries.keys()]);
    if (openComposers.length > 0) {
      useComposeStore.getState().restore(openComposers[0].id);
      toastManager.add({ title: m.discard_in_composer() });
    }
    if (actionableIds.length === 0) return;

    const deleteLabel = getBatchEmailDeleteLabel(folder, actionableIds.length);
    const confirmed = await confirm({
      title: deleteLabel,
      description: getBatchEmailDeleteConfirmation(folder, actionableIds.length),
      confirmLabel: deleteLabel,
    });
    if (!confirmed) return;

    try {
      await batchEmails.mutateAsync({
        mailboxId,
        payload: { action: "delete", ids: actionableIds },
      });
      if (selectedEmailId && actionableIds.includes(selectedEmailId)) closePanel();
      const maxPage = Math.max(1, Math.ceil(Math.max(0, totalCount - actionableIds.length) / PAGE_SIZE));
      if (page > maxPage) setPage(maxPage);
      const conversations = m.conversations_count({ count: actionableIds.length });
      const isPermanent = folder === Folders.TRASH || folder === Folders.DRAFT;
      setStatusAnnouncement(isPermanent ? m.batch_deleted({ conversations }) : m.batch_trashed({ conversations }));
      exitSelectionMode(true);
    } catch (error) {
      toastManager.add({
        title: error instanceof ApiError ? error.message : m.error_unexpected(),
        variant: "error",
      });
    }
  };

  const handleRowClick = (email: Email) => {
    selectEmail(email.id);
    if (mailboxId && hasUnread(email)) {
      if (email.thread_id && email.thread_count && email.thread_count > 1) {
        markThreadRead.mutate({
          mailboxId,
          threadId: email.thread_id,
        });
      } else {
        updateEmail.mutate({
          mailboxId,
          id: email.id,
          data: { read: true },
        });
      }
    }
  };

  const formatParticipants = (email: Email): string => {
    if (email.participants) {
      const addresses = email.participants
        .split(",")
        .map((p) => p.trim())
        .filter((address, idx, arr) => address && arr.indexOf(address) === idx);
      if (addresses.length > 0) return addresses.join(", ");
    }
    return email.sender;
  };

  return (
    <MailboxSplitView selectedEmailId={selectedEmailId}>
      {confirmationDialog}
      <p role="status" aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </p>

      <EmailListHeader
        folder={folder}
        folderName={folderName}
        totalCount={totalCount}
        visibleCount={emails.length}
        isSelectionMode={selectionActive}
        isRefreshing={isRefreshing}
        isPageTransitioning={isPlaceholderData}
        selectedCount={selectedCount}
        allVisibleSelected={allVisibleSelected}
        someVisibleSelected={someVisibleSelected}
        markAsRead={markSelectedAsRead}
        isPending={batchEmails.isPending}
        moveToFolders={moveToFolders}
        selectModeButtonRef={selectModeButtonRef}
        onRefresh={handleRefresh}
        onEnterSelectionMode={() => setIsSelectionMode(true)}
        onExitSelectionMode={() => exitSelectionMode(true)}
        onToggleSelectAll={handleToggleSelectAll}
        onMove={handleBatchMove}
        onMarkRead={handleBatchMarkRead}
        onDelete={handleBatchDelete}
      />

      {/* Email rows */}
      <div className="flex-1 overflow-y-auto">
        {isRefreshing && emails.length === 0 ? (
          <EmailListSkeleton />
        ) : emails.length > 0 ? (
          <div className={isPlaceholderData ? "pointer-events-none opacity-60 transition-opacity" : undefined}>
            {emails.map((email) => {
              const isBatchSelected = selectionActive && selectedEntries.has(email.id);
              const isHighlighted = selectionActive ? isBatchSelected : selectedEmailId === email.id;
              const summary = email.ai_summary?.trim();
              const snippet = summary || getSnippetText(email.snippet);
              return (
                <div
                  key={email.id}
                  role={selectionActive ? "checkbox" : "button"}
                  aria-checked={selectionActive ? isBatchSelected : undefined}
                  tabIndex={0}
                  onClick={(e) => {
                    if (isPlaceholderData) return;
                    if (selectionActive) {
                      toggleEmailSelection(email, e.shiftKey);
                    } else {
                      handleRowClick(email);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (isPlaceholderData) return;
                      if (selectionActive) toggleEmailSelection(email, e.shiftKey);
                      else handleRowClick(email);
                    } else if (e.key === " ") {
                      e.preventDefault();
                    }
                  }}
                  onKeyUp={(e) => {
                    if (e.key === " ") {
                      if (isPlaceholderData) return;
                      if (selectionActive) toggleEmailSelection(email, e.shiftKey);
                      else handleRowClick(email);
                    }
                  }}
                  className={`group border-kumo-line flex w-full cursor-pointer items-center gap-3 border-b px-4 py-2.5 text-left transition-colors md:px-6 md:py-3 ${
                    isPanelOpen ? "md:px-4 md:py-2.5" : ""
                  } ${selectionActive ? "select-none" : ""} ${isHighlighted ? "bg-kumo-tint" : "hover:bg-kumo-tint"}`}
                >
                  {selectionActive && (
                    <span
                      aria-hidden="true"
                      className={`flex size-4 shrink-0 items-center justify-center rounded-sm ring transition-colors ${
                        isBatchSelected
                          ? "bg-kumo-contrast ring-kumo-contrast text-kumo-inverse"
                          : "bg-kumo-base ring-kumo-hairline"
                      }`}
                    >
                      {isBatchSelected && <CheckIcon size={12} weight="bold" />}
                    </span>
                  )}

                  {/* Unread dot */}
                  <div className="flex w-2.5 shrink-0 justify-center">
                    {hasUnread(email) && <div className="bg-kumo-brand size-2 rounded-full" />}
                  </div>

                  {/* Star */}
                  {selectionActive ? (
                    <span aria-hidden="true" className="shrink-0 p-0.5">
                      <StarIcon
                        size={16}
                        weight={email.starred ? "fill" : "regular"}
                        className={email.starred ? "text-kumo-warning" : "text-kumo-subtle"}
                      />
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="shrink-0 cursor-pointer border-0 bg-transparent p-0.5"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleStar(e, email);
                      }}
                    >
                      <StarIcon
                        size={16}
                        weight={email.starred ? "fill" : "regular"}
                        className={email.starred ? "text-kumo-warning" : "text-kumo-subtle hover:text-kumo-warning"}
                      />
                    </button>
                  )}

                  {/* Content */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`min-w-0 flex-1 truncate text-sm ${hasUnread(email) ? "text-kumo-default font-semibold" : "text-kumo-subtle"}`}
                      >
                        {formatParticipants(email)}
                      </span>
                      {(email.thread_count ?? 1) > 1 && (
                        <span className="text-kumo-subtle bg-kumo-fill shrink-0 rounded-full px-1.5 py-0.5 text-xs font-medium">
                          {email.thread_count}
                        </span>
                      )}
                      {email.has_draft && (
                        <span className="text-kumo-danger shrink-0 text-xs font-medium">{m.draft()}</span>
                      )}
                      {email.needs_reply && !email.has_draft && (
                        <Tooltip
                          content={m.needs_reply()}
                          render={
                            <span className="text-kumo-warning shrink-0">
                              <ArrowBendUpLeftIcon size={14} weight="bold" />
                            </span>
                          }
                        />
                      )}
                      <span className="text-kumo-subtle ml-auto shrink-0 text-sm">{formatListDate(email.date)}</span>
                    </div>
                    <div className="mt-0.5 truncate text-sm">
                      <span className={hasUnread(email) ? "text-kumo-default font-medium" : "text-kumo-subtle"}>
                        {email.subject}
                      </span>
                    </div>
                    {snippet && (
                      <div className="text-kumo-subtle mt-0.5 flex items-center gap-1 text-sm">
                        {summary && (
                          <span role="img" aria-label={m.ai_summary()} className="shrink-0">
                            <ListStarIcon size={14} aria-hidden="true" />
                          </span>
                        )}
                        <span className="min-w-0 truncate">{snippet}</span>
                      </div>
                    )}
                  </div>

                  {/* Hover actions */}
                  {!selectionActive && (
                    <div className="hidden shrink-0 items-center group-hover:flex">
                      <Tooltip
                        content={email.read ? m.mark_unread() : m.mark_read()}
                        render={
                          <Button
                            variant="ghost"
                            shape="square"
                            size="sm"
                            icon={email.read ? <EnvelopeSimpleIcon size={14} /> : <EnvelopeOpenIcon size={14} />}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (mailboxId)
                                updateEmail.mutate({
                                  mailboxId,
                                  id: email.id,
                                  data: { read: !email.read },
                                });
                            }}
                            aria-label={email.read ? m.mark_unread() : m.mark_read()}
                          />
                        }
                      />
                      <Tooltip
                        content={getEmailDeleteLabel(email.folder_id)}
                        render={
                          <Button
                            variant="ghost"
                            shape="square"
                            size="sm"
                            icon={<TrashIcon size={14} />}
                            onClick={(e) => handleDelete(e, email)}
                            aria-label={getEmailDeleteLabel(email.folder_id)}
                          />
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <FolderEmptyState folder={folder} onCompose={() => startCompose(mailboxId)} />
        )}
      </div>

      {/* Pagination */}
      {totalCount > PAGE_SIZE && (
        <div className="border-kumo-line flex shrink-0 justify-center border-t p-4">
          <MailPagination page={page} setPage={handlePageChange} perPage={PAGE_SIZE} totalCount={totalCount} />
        </div>
      )}
    </MailboxSplitView>
  );
}
