"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, HelpCircle, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";

type DialogKind = "confirm" | "prompt";

interface DialogRequest {
  kind: DialogKind;
  title?: string;
  message: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  resolve: (value: any) => void;
}

type Listener = (req: DialogRequest) => void;

const listeners = new Set<Listener>();

function inferDanger(message: string): boolean {
  return /\b(hapus|permanen|cabut|batalkan|nonaktifkan|delete|remove|revoke|cancel)\b/i.test(message);
}

export function showConfirm(
  message: string,
  options?: { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean },
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req: DialogRequest = {
      kind: "confirm",
      message,
      title: options?.title,
      confirmLabel: options?.confirmLabel,
      cancelLabel: options?.cancelLabel,
      danger: options?.danger ?? inferDanger(message),
      resolve,
    };
    if (listeners.size === 0) {
      resolve(false);
      return;
    }
    listeners.forEach((fn) => fn(req));
  });
}

export function showPrompt(
  message: string,
  defaultValue = "",
  options?: { title?: string; confirmLabel?: string; cancelLabel?: string },
): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const req: DialogRequest = {
      kind: "prompt",
      message,
      defaultValue,
      title: options?.title,
      confirmLabel: options?.confirmLabel,
      cancelLabel: options?.cancelLabel,
      danger: false,
      resolve,
    };
    if (listeners.size === 0) {
      resolve(null);
      return;
    }
    listeners.forEach((fn) => fn(req));
  });
}

export function GlobalDialogProvider() {
  const [queue, setQueue] = useState<DialogRequest[]>([]);
  const [inputValue, setInputValue] = useState("");

  const active = queue[0] ?? null;

  useEffect(() => {
    const onRequest: Listener = (req) => {
      setQueue((prev) => [...prev, req]);
    };
    listeners.add(onRequest);
    return () => {
      listeners.delete(onRequest);
    };
  }, []);

  useEffect(() => {
    if (active?.kind === "prompt") {
      setInputValue(active.defaultValue ?? "");
    }
  }, [active]);

  const closeDialog = (result: boolean | string | null) => {
    if (!active) return;
    active.resolve(result);
    setQueue((prev) => prev.slice(1));
  };

  if (!active) return null;

  const isDanger = Boolean(active.danger);
  const title =
    active.title ||
    (active.kind === "prompt"
      ? "Masukkan Informasi"
      : isDanger
        ? "Konfirmasi Tindakan"
        : "Konfirmasi");

  const confirmText =
    active.confirmLabel ||
    (active.kind === "prompt"
      ? "Lanjutkan"
      : isDanger
        ? "Ya, Lanjutkan"
        : "Konfirmasi");

  return (
    <Modal
      isOpen={Boolean(active)}
      onClose={() => closeDialog(active.kind === "prompt" ? null : false)}
      title={title}
      size="md"
    >
      <div className="space-y-4">
        <div
          className={`flex items-start gap-3 rounded-xl border p-3.5 text-xs leading-6 ${
            isDanger
              ? "border-red-200 bg-red-50/70 text-red-900"
              : "border-[#DCE8F5] bg-[#F4F9FF] text-[#163D64]"
          }`}
        >
          <div
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              isDanger ? "bg-red-100 text-red-600" : "bg-[#E7F2FF] text-[#0876CD]"
            }`}
          >
            {isDanger ? <AlertTriangle size={16} /> : <HelpCircle size={16} />}
          </div>
          <p className="whitespace-pre-line">{active.message}</p>
        </div>

        {active.kind === "prompt" && (
          <div>
            <textarea
              rows={3}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              autoFocus
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] outline-none transition focus:border-[#163D64] focus:bg-white"
              placeholder="Ketik di sini..."
            />
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => closeDialog(active.kind === "prompt" ? null : false)}
            className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#475569] transition hover:bg-[#F8FAFC] cursor-pointer"
          >
            {active.cancelLabel || "Batal"}
          </button>
          <button
            type="button"
            onClick={() => closeDialog(active.kind === "prompt" ? inputValue : true)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-2xs transition cursor-pointer ${
              isDanger
                ? "bg-red-600 hover:bg-red-700"
                : "bg-[#163D64] hover:bg-[#0876CD]"
            }`}
          >
            {isDanger && <Trash2 size={13} />}
            {confirmText}
          </button>
        </div>
      </div>
    </Modal>
  );
}
