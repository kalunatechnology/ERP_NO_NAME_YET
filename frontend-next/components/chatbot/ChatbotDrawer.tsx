"use client";
import { showConfirm } from "@/components/ui/GlobalDialogProvider";
/**
 * File: frontend-next/components/chatbot/ChatbotDrawer.tsx
 *
 * Purpose: Defines the React component and its user-facing responsibility in the Marka+/Arsalynk frontend.
 * Integration: Called by Next routing or parent components; API and browser-state effects are documented on the responsible functions below.
 * Boundary: This file owns presentation/orchestration only and relies on shared context/API modules for identity and persistence.
 */

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  X,
  ArrowRight,
  StopCircle,
} from "lucide-react";
import {
  ChatMessage,
} from "@/types/chatbot";
import {
  getMarbotStatus,
  getNativeConversations,
  getNativeConversation,
  streamChatCompletion,
  executeMarbotAction,
  ChatbotRequestError,
} from "@/services/chatbot.service";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { MarkaPlusName } from "@/components/brand/MarkaPlusName";

interface ChatbotDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser?: {
    id?: string | number;
    username?: string;
    email?: string;
    companyName?: string;
    companyId?: string;
    authorityKey?: string;
  };
}

const QUICK_ACTIONS = [
  { label: "Panduan CRM", prompt: "Jelaskan modul CRM dan panduan yang tersedia untuk saya." },
  { label: "Opportunity CRM", prompt: "Tampilkan opportunity CRM yang dapat saya akses." },
  { label: "Panduan laporan kerja", prompt: "Laporan kerja di mana?" },
  { label: "Panduan notulensi", prompt: "Bagaimana cara mengisi notulensi meeting?" },
  {
    label: "Task terlambat",
    prompt: "Berapa task proyek yang overdue untuk akses saya?",
  },
  {
    label: "Biaya proyek",
    prompt: "Berapa total biaya proyek yang diakui bulan ini untuk company aktif?",
  },
  {
    label: "Task berjalan",
    prompt: "Berapa task proyek yang masih in progress untuk akses saya?",
  },
  {
    label: "Tiket terbuka",
    prompt: "Berapa tiket support yang masih terbuka untuk akses saya?",
  },
];

// MarBot Snowflake / Star Icon
/**
 * MarBotIcon coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function MarBotIcon({ size = 32, className = "" }: { size?: number; className?: string }) {
  return (
    <div
      className={`rounded-full flex items-center justify-center text-white flex-shrink-0 shadow-xs ${className}`}
      style={{
        width: size,
        height: size,
        backgroundColor: "#0876CD",
      }}
    >
      <svg
        width={size * 0.62}
        height={size * 0.62}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <line x1="12" y1="2" x2="12" y2="22" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
        <line x1="4.93" y1="19.07" x2="19.07" y2="4.93" />
      </svg>
    </div>
  );
}

/**
 * ChatbotDrawer coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
export function ChatbotDrawer({ isOpen, onClose, currentUser }: ChatbotDrawerProps) {
  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputMessage, setInputMessage] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [assistantMode, setAssistantMode] = useState<'HELPER' | 'DASHBOARD'>('HELPER');
  const [dashboardAvailable, setDashboardAvailable] = useState(false);
  const [nativeRuntime, setNativeRuntime] = useState(false);
  const [history, setHistory] = useState<Array<{ id: string; title: string }>>([]);
  const [historyError, setHistoryError] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const historyControllerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!isOpen || !nativeRuntime || isStreaming) return;
    const controller = new AbortController();
    setHistoryError('');
    getNativeConversations(controller.signal).then(setHistory).catch(error => {
      if (error?.name !== 'AbortError') setHistoryError(error.message);
    });
    return () => controller.abort();
  }, [isOpen, nativeRuntime, isStreaming, currentUser?.id, currentUser?.companyName, currentUser?.authorityKey, currentUser?.companyId]);
  useEffect(() => {
    abortControllerRef.current?.abort();
    historyControllerRef.current?.abort();
    historyControllerRef.current = null;
    setLoadingHistory(false);
    setMessages([]);
    setCurrentConversationId(null);
    setHistory([]);
    setHistoryError('');
    setIsStreaming(false);
    setAssistantMode('HELPER');
    return () => { abortControllerRef.current?.abort(); historyControllerRef.current?.abort(); };
  }, [currentUser?.id, currentUser?.companyName, currentUser?.authorityKey, currentUser?.companyId]);
  const [currentTime, setCurrentTime] = useState("10.15");
  const [connectionState, setConnectionState] = useState<"checking" | "database" | "knowledge" | "offline">("checking");

  // Streaming controller ref
  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Set formatted time
  useEffect(() => {
    const now = new Date();
    const formatted = `${String(now.getHours()).padStart(2, "0")}.${String(now.getMinutes()).padStart(2, "0")}`;
    setCurrentTime(formatted);
  }, []);

  // Auto scroll to bottom
  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isStreaming, scrollToBottom]);

  // Focus input when drawer opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 200);
    }
  }, [isOpen, currentUser?.id, currentUser?.companyName]);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    setConnectionState("checking");
    getMarbotStatus(controller.signal)
      .then((status) => {
        setNativeRuntime(status.contractMode === 'native');
        setDashboardAvailable(Boolean(status.dashboardAvailable));
        setConnectionState(status.online ? (status.mcpLiteReady ? "database" : "knowledge") : "offline");
      })
      .catch((error) => {
        if (error?.name !== "AbortError") setConnectionState("offline");
      });
    return () => controller.abort();
  }, [isOpen, currentUser?.id, currentUser?.authorityKey, currentUser?.companyId]);

  // Stop Generation
/**
 * handleStopStreaming coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleStopStreaming = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
    setMessages((prev) =>
      prev.map((msg) => (msg.isStreaming ? { ...msg, isStreaming: false } : msg))
    );
  };

  // Send Message
/**
 * handleSendMessage coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleSendMessage = async (textToSend?: string) => {
    const query = (textToSend || inputMessage).trim();
    if (!query || isStreaming || loadingHistory) return;

    setInputMessage("");

    // User message
    const userMsgId = `user_${Date.now()}`;
    const userMsg: ChatMessage = {
      id: userMsgId,
      role: "user",
      content: query,
      createdAt: new Date().toISOString(),
    };

    // Placeholder assistant message
    const assistantMsgId = `asst_${Date.now()}`;
    const assistantPlaceholder: ChatMessage = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      // The signed enterprise chat endpoint creates an owned conversation.
      await streamChatCompletion({
        message: query,
        ...(nativeRuntime ? { mode: assistantMode } : {}),
        conversationId: currentConversationId,
        signal: controller.signal,
        onChunk: (delta) => {
          if (controller.signal.aborted || abortControllerRef.current !== controller) return;
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? { ...msg, content: msg.content + delta }
                : msg
            )
          );
        },
        onDone: (meta) => {
          if (controller.signal.aborted || abortControllerRef.current !== controller) return;
          if (meta.conversationId) setCurrentConversationId(meta.conversationId);
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId ? { ...msg, isStreaming: false, action: meta.action } : msg
            )
          );
          setIsStreaming(false);
        },
        onError: (error) => {
          if (controller.signal.aborted || abortControllerRef.current !== controller) return;
          setIsStreaming(false);
          const authorityChanged = error instanceof ChatbotRequestError && error.status === 403 && error.code === 'MARBOT_AUTHORITY_CHANGED';
          if (error instanceof ChatbotRequestError && error.status === 403) {
            if (error.code === 'MARBOT_CONVERSATION_UNAVAILABLE' || error.code === 'MARBOT_AUTHORITY_CHANGED') {
              setCurrentConversationId(null);
            }
            if (authorityChanged) {
              setHistory([]);
              setAssistantMode('HELPER');
              setDashboardAvailable(false);
            }
          }
          setMessages((prev) =>
            prev.filter((msg) => !authorityChanged || msg.id === userMsgId || msg.id === assistantMsgId).map((msg) =>
              msg.id === assistantMsgId
                ? {
                    ...msg,
                    isStreaming: false,
                    content:
                      [msg.content, `Respons gagal: ${error.message || "Marka Plus belum dapat menjawab. Silakan coba kembali."}`].filter(Boolean).join('\n\n'),
                  }
                : msg
            )
          );
        },
      });
    } catch (err: any) {
      if (err.name !== "AbortError" && !controller.signal.aborted) {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantMsgId
              ? {
                  ...msg,
                  isStreaming: false,
                  content:
                    msg.content ||
                    "Maaf, respon tidak dapat dimuat saat ini.",
                }
              : msg
          )
        );
      }
      if (abortControllerRef.current === controller) setIsStreaming(false);
    } finally {
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
    }
  };

/**
 * handleKeyDown coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end select-none">
      {/* ── Backdrop Overlay ── */}
      <div
        className="absolute inset-0 bg-black/25 backdrop-blur-[1px] transition-opacity duration-200"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* ── MarBot Slide-Over Panel ── */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Marka Plus assistant"
        className="relative z-10 min-w-0 flex-shrink-0 overflow-hidden flex flex-col h-full w-full sm:w-[410px] bg-white shadow-2xl transition-all duration-300 animate-in slide-in-from-right-full font-sans"
        style={{
          boxShadow: "-4px 0 24px rgba(0,0,0,0.08)",
        }}
      >
        {/* ── Header Matching Screenshot ── */}
        <div className="min-w-0 w-full flex items-center justify-between px-5 py-4 border-b border-[#F0F2F5] bg-white flex-shrink-0">
          <div className="flex items-center gap-3">
            <MarBotIcon size={34} />
            <div className="flex flex-col">
              <span className="font-bold text-[15px] text-[#1E293B] leading-snug">
                <MarkaPlusName />
              </span>
              <span className="flex items-center gap-1.5 text-[11px] text-[#64748B] font-medium leading-tight">
                <span className={`w-1.5 h-1.5 rounded-full ${
                  connectionState === "database"
                    ? "bg-emerald-500"
                    : connectionState === "knowledge"
                      ? "bg-sky-500"
                    : connectionState === "offline"
                      ? "bg-red-500"
                      : "bg-amber-400 animate-pulse"
                }`} />
                {connectionState === "database"
                  ? "Online · Terhubung ke ERP"
                  : connectionState === "knowledge"
                    ? "Online · Panduan tersedia"
                  : connectionState === "offline"
                    ? "Tidak terhubung"
                    : "Memeriksa koneksi"}
              </span>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1 rounded-md text-[#64748B] hover:text-black hover:bg-gray-100 transition-colors"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* ── Main Chat Scrollable Content ── */}
        {nativeRuntime && <div className="min-w-0 w-full flex items-center gap-2 border-b px-5 py-2 text-xs">
          <button disabled={isStreaming} onClick={() => setAssistantMode('HELPER')} aria-pressed={assistantMode === 'HELPER'} className={`rounded-lg px-3 py-2 ${assistantMode === 'HELPER' ? 'bg-blue-100 text-blue-800' : ''}`}>AI Helper</button>
          {dashboardAvailable && <button disabled={isStreaming} onClick={() => setAssistantMode('DASHBOARD')} aria-pressed={assistantMode === 'DASHBOARD'} className={`rounded-lg px-3 py-2 ${assistantMode === 'DASHBOARD' ? 'bg-blue-100 text-blue-800' : ''}`}>Dashboard Assistant</button>}
          <button disabled={isStreaming} onClick={() => { setMessages([]); setCurrentConversationId(null); }} className="ml-auto text-blue-700">Chat baru</button>
        </div>}
        {nativeRuntime && history.length > 0 && <div className="px-5 py-2">
          <select aria-label="Riwayat percakapan" className="w-full rounded-lg border p-2 text-xs" value={currentConversationId || ''} disabled={isStreaming || loadingHistory} onChange={async event => {
            const id = event.target.value;
            if (!id) { setMessages([]); setCurrentConversationId(null); return; }
            setLoadingHistory(true);
            setHistoryError('');
            historyControllerRef.current?.abort();
            const controller = new AbortController();
            historyControllerRef.current = controller;
            try { const restored = await getNativeConversation(id, controller.signal); if (!controller.signal.aborted) { setMessages(restored); setCurrentConversationId(id); } }
            catch (error) { if (!controller.signal.aborted) setHistoryError(error instanceof Error ? error.message : 'Riwayat tidak tersedia.'); }
            finally { if (historyControllerRef.current === controller) { setLoadingHistory(false); historyControllerRef.current = null; } }
          }}><option value="">Percakapan baru</option>{history.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
        </div>}
        {historyError && <p role="status" className="px-5 text-xs text-red-600">{historyError}</p>}
        <div role="log" aria-live="polite" aria-busy={isStreaming} className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden px-5 py-4 flex flex-col space-y-4">
          {/* Default MarBot Intro Message & Quick Actions (Shown only on initial state) */}
          {messages.length === 0 && (
            <div className="flex flex-col space-y-4">
              <div className="flex flex-col space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#334155]">
                  <MarBotIcon size={20} />
                  <MarkaPlusName compact />
                  <span className="text-[#94A3B8] font-normal">· {currentTime}</span>
                </div>

                <div className="rounded-2xl p-4 bg-[#F6F7F9] text-[#334155] text-[13px] leading-relaxed max-w-[95%]">
                  {assistantMode === 'DASHBOARD' ? 'Saya membantu merangkum progres proyek, tugas, risiko, dan KPI yang tercatat sesuai hak akses Anda.' : 'Halo! Saya Marka Plus. Saya bisa menjawab pertanyaan umum, mencari panduan dari referensi ERP, dan mengambil data ERP/CRM sesuai hak akses Anda. Untuk perubahan data, saya akan meminta konfirmasi sebelum menjalankannya.'}
                </div>

              </div>

              {/* ── Quick Actions Section (Initial Screen Only) ── */}
              <div className="pt-2 flex flex-col space-y-2">
                <span className="text-[13px] font-semibold text-[#64748B]">
                  Coba tanyakan
                </span>

                <div className="flex flex-col space-y-1.5">
                  {(assistantMode === 'DASHBOARD' ? [
                    { label: 'Ringkasan mingguan', prompt: 'Apa yang tim saya kerjakan minggu ini?' },
                    { label: 'Progres dan risiko proyek', prompt: 'Ringkas progres proyek dan tugas terlambat.' },
                    { label: 'KPI bulan ini', prompt: 'Bagaimana KPI dan target bulan ini?' },
                  ] : QUICK_ACTIONS).map((item, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleSendMessage(item.prompt)}
                      disabled={isStreaming}
                      className="w-full text-left px-4 py-2.5 rounded-xl bg-[#E7F2FF] hover:bg-[#E7F2FF] active:scale-98 transition-all text-[12.5px] font-medium text-[#163D64] disabled:opacity-50 cursor-pointer shadow-2xs"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Dynamic Message Feed */}
          {messages.map((msg) => {
            const isUser = msg.role === "user";
            return (
              <div key={msg.id} className="flex flex-col space-y-1">
                {!isUser && (
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#334155]">
                    <MarBotIcon size={20} />
                    <MarkaPlusName compact />

              </div>
                )}

                <div
                  className={`min-w-0 overflow-hidden rounded-2xl p-3.5 text-[13px] leading-relaxed max-w-[92%] ${
                    isUser
                      ? "ml-auto bg-[#0876CD] text-white rounded-br-xs"
                      : "bg-[#F6F7F9] text-[#334155] rounded-bl-xs"
                  }`}
                >
                  {isUser ? (
                    <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                  ) : (
                    <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                      {msg.content ? (
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            h1: ({ children }) => (
                              <h1 className="text-[15px] font-bold text-[#1E293B] mt-2.5 mb-1.5 first:mt-0">
                                {children}
                              </h1>
                            ),
                            h2: ({ children }) => (
                              <h2 className="text-[14px] font-bold text-[#1E293B] mt-2 mb-1 first:mt-0">
                                {children}
                              </h2>
                            ),
                            h3: ({ children }) => (
                              <h3 className="text-[13.5px] font-bold text-[#1E293B] mt-2.5 mb-1 first:mt-0">
                                {children}
                              </h3>
                            ),
                            p: ({ children }) => (
                              <p className="mb-2 last:mb-0 leading-relaxed text-[#334155]">
                                {children}
                              </p>
                            ),
                            ul: ({ children }) => (
                              <ul className="list-disc pl-5 space-y-1 mb-2 last:mb-0 text-[#334155]">
                                {children}
                              </ul>
                            ),
                            ol: ({ children }) => (
                              <ol className="list-decimal pl-5 space-y-1 mb-2 last:mb-0 text-[#334155]">
                                {children}
                              </ol>
                            ),
                            li: ({ children }) => (
                              <li className="leading-relaxed">
                                {children}
                              </li>
                            ),
                            strong: ({ children }) => (
                              <strong className="font-semibold text-[#1E293B]">
                                {children}
                              </strong>
                            ),
                            em: ({ children }) => <em className="italic">{children}</em>,
                            blockquote: ({ children }) => (
                              <blockquote className="border-l-3 border-[#0876CD] pl-3 py-1 text-[#64748B] italic my-2 bg-[#FDFDFD] rounded-r text-[12.5px]">
                                {children}
                              </blockquote>
                            ),
                            code({ node, className, children, ...props }: any) {
                              const isInline = !className && typeof children === "string" && !children.includes("\n");
                              if (isInline) {
                                return (
                                  <code
                                    className="bg-black/5 text-[#1E293B] px-1.5 py-0.5 rounded text-[12px] font-mono font-medium"
                                    {...props}
                                  >
                                    {children}
                                  </code>
                                );
                              }
                              return (
                                <pre className="bg-[#1E293B] text-gray-100 p-3 rounded-xl overflow-x-auto text-[12px] font-mono my-2.5 shadow-inner">
                                  <code {...props}>{children}</code>
                                </pre>
                              );
                            },
                            table: ({ children }) => (
                              <div className="overflow-x-auto my-2.5 border border-gray-200 rounded-lg shadow-2xs">
                                <table className="min-w-[480px] w-full text-[12px] border-collapse text-left">
                                  {children}
                                </table>
                              </div>
                            ),
                            thead: ({ children }) => (
                              <thead className="bg-[#E7F2FF]/80 text-[#163D64] font-semibold border-b border-gray-200">
                                {children}
                              </thead>
                            ),
                            th: ({ children }) => (
                              <th className="min-w-[96px] px-3 py-2 font-semibold">
                                {children}
                              </th>
                            ),
                            td: ({ children }) => (
                              <td className="min-w-[96px] align-top px-3 py-2 border-b border-gray-100 last:border-b-0 text-[#334155]">
                                {children}
                              </td>
                            ),
                            a: ({ href, children }) => (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#0876CD] underline font-medium hover:text-[#163D64] transition-colors"
                              >
                                {children}
                              </a>
                            ),
                            hr: () => <hr className="my-2.5 border-[#E2E8F0]" />,
                          }}
                        >
                          {msg.content}
                        </ReactMarkdown>
                      ) : (
                        msg.isStreaming && "Sedang memproses..."
                      )}
                      {msg.isStreaming && (
                        <span className="inline-block w-1.5 h-3 bg-[#0876CD] ml-1 animate-pulse align-middle" />
                      )}
                    </div>
                  )}
                </div>
                {msg.action && !msg.actionState && (
                  <button type="button" disabled={isStreaming || loadingHistory} className="self-start rounded-lg bg-[#0876CD] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    onClick={async () => {
                      if (!await showConfirm('Simpan usulan ini ke ERP sesuai field yang ditampilkan?')) return;
                      setMessages(prev => prev.map(item => item.id === msg.id ? { ...item, actionState: 'running' } : item));
                      try {
                        const result = await executeMarbotAction(msg.action!);
                        setMessages(prev => prev.map(item => item.id === msg.id ? { ...item, actionState: 'verified', content: `${item.content}\n\n${result}` } : item));
                      } catch (error: any) {
                        const detail = error.response?.data?.error?.message || error.response?.data?.message || error.message;
                        setMessages(prev => prev.map(item => item.id === msg.id ? { ...item, actionState: 'failed', content: `${item.content}\n\nOperasi belum terverifikasi: ${detail}` } : item));
                      }
                    }}>Konfirmasi dan simpan</button>
                )}
                {msg.actionState === 'running' && <p role="status" className="text-xs text-[#0876CD]">Menyimpan dan memverifikasi data ERP…</p>}
              </div>
            );
          })}

          <div ref={messagesEndRef} />
        </div>

        {/* Stop Streaming Indicator */}
        {isStreaming && (
          <div className="flex justify-center pb-2">
            <button
              onClick={handleStopStreaming}
              className="flex items-center gap-1 px-3 py-1 bg-white border border-red-200 text-red-600 rounded-full text-xs font-medium hover:bg-red-50 shadow-xs"
            >
              <StopCircle size={13} />
              Hentikan
            </button>
          </div>
        )}

        {/* ── Input Box & Disclaimer Footer Matching Screenshot ── */}
        <div className="px-5 pb-5 pt-1 flex flex-col space-y-2 flex-shrink-0">
          <div className="flex items-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 focus-within:border-[#0876CD] focus-within:bg-white focus-within:ring-1 focus-within:ring-[#0876CD] transition-all">
            <input
              ref={inputRef}
              type="text"
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Tanya apa saja, atau minta panduan dan data ERP/CRM…"
              maxLength={4000}
              disabled={isStreaming}
              className="flex-1 bg-transparent text-[13px] text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-hidden disabled:opacity-60"
            />

            <button
              onClick={() => handleSendMessage()}
              disabled={!inputMessage.trim() || isStreaming}
              className="p-1 rounded-lg text-[#0876CD] hover:bg-[#E7F2FF] disabled:opacity-40 disabled:hover:bg-transparent transition-colors ml-1 cursor-pointer"
              title="Send"
            >
              <ArrowRight size={18} strokeWidth={2.5} />
            </button>
          </div>

          <div className="text-center">
            <span className="text-[11px] text-[#64748B] font-normal leading-tight">
              Jawaban umum tidak membaca database; data ERP/CRM mengikuti izin dan sumber yang tersedia.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ChatbotDrawer;
