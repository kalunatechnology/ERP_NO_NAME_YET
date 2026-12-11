"use client";

import { ChangeEvent, useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Archive, Barcode, Download, ExternalLink, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, FolderOpen, Link2, LoaderCircle, Package, Plus, RefreshCw, Save, Upload, Warehouse as WarehouseIcon, X } from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { canAccessRoute } from "@/lib/access/module-contract";
import { AccessDeniedState } from "@/components/ui/AccessDeniedState";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { TablePagination, TableSearchBar, useTablePagination } from "@/components/ui/TablePagination";
import { UniversalInventoryV2Workspace } from "@/components/inventory/UniversalInventoryV2Workspace";
import {
  createSerialNumber,
  downloadInventoryDocument,
  InventoryDocument,
  loadInventoryDocuments,
  loadInventoryProducts,
  InventoryProductCategory,
  loadInventoryProductCategories,
  InventoryWarehouse,
  loadInventoryWarehouses,
  InventoryWarehouseLocation,
  loadInventoryWarehouseLocations,
  loadSerialNumbers,
  saveInventoryProduct,
  saveInventoryProductCategory,
  saveInventoryWarehouse,
  saveInventoryWarehouseLocation,
  uploadInventoryDocument,
} from "@/lib/api/inventory.api";

type TabKey = "overview" | "transfers" | "reservations" | "assets" | "warehouse" | "files";
type FileKind = "DOCUMENT" | "IMAGE" | "AUDIO" | "VIDEO" | "LINK" | "OTHER";

const FILE_KIND_META: Record<FileKind, { label: string; badgeClass: string; iconBgClass: string }> = {
  DOCUMENT: { label: "Dokumen", badgeClass: "bg-blue-50 text-blue-700 border-blue-200", iconBgClass: "bg-blue-50 text-blue-700" },
  IMAGE: { label: "Gambar", badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200", iconBgClass: "bg-emerald-50 text-emerald-700" },
  AUDIO: { label: "Audio", badgeClass: "bg-purple-50 text-purple-700 border-purple-200", iconBgClass: "bg-purple-50 text-purple-700" },
  VIDEO: { label: "Video", badgeClass: "bg-amber-50 text-amber-800 border-amber-200", iconBgClass: "bg-amber-50 text-amber-700" },
  LINK: { label: "Link", badgeClass: "bg-sky-50 text-sky-700 border-sky-200", iconBgClass: "bg-sky-50 text-sky-700" },
  OTHER: { label: "Lainnya", badgeClass: "bg-slate-100 text-slate-700 border-slate-200", iconBgClass: "bg-slate-100 text-slate-700" },
};

const INTERNAL_FILE_CATEGORIES = [
  { value: "GENERAL", label: "Umum" },
  { value: "DOCUMENT", label: "Dokumen" },
  { value: "PRODUCT_IMPORT", label: "Impor produk" },
  { value: "PRODUCT_SPEC", label: "Spesifikasi produk" },
  { value: "POLICY", label: "Kebijakan / SOP" },
  { value: "CONTRACT", label: "Kontrak / komersial" },
  { value: "WARRANTY", label: "Garansi / manual" },
  { value: "IMAGE", label: "Gambar" },
  { value: "VIDEO", label: "Video" },
  { value: "AUDIO", label: "Audio" },
  { value: "OTHER", label: "Lainnya" },
] as const;

const INTERNAL_FILE_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  INTERNAL_FILE_CATEGORIES.map((item) => [item.value, item.label])
);

function classifyInternalFile(doc: InventoryDocument): FileKind {
  if (doc.is_link || doc.mime_type === "text/uri-list") return "LINK";
  const mime = String(doc.mime_type || "").toLowerCase();
  const ext = String(doc.file_name || "").split(".").pop()?.toLowerCase() ?? "";

  if (mime.startsWith("image/") || ["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) return "IMAGE";
  if (mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "aac"].includes(ext)) return "AUDIO";
  if (mime.startsWith("video/") || ["mp4", "webm", "mov"].includes(ext)) return "VIDEO";
  if (
    mime === "application/pdf" ||
    mime.includes("word") ||
    mime.includes("document") ||
    mime.includes("sheet") ||
    mime.includes("excel") ||
    mime.includes("presentation") ||
    mime.startsWith("text/") ||
    ["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt", "ppt", "pptx"].includes(ext)
  ) {
    return "DOCUMENT";
  }
  return "OTHER";
}
type ProductForm = {
  product_code: string; product_name: string; product_type: string; category_id: string; costing_method: string;
  stock_item: boolean; purchase_item: boolean; sales_item: boolean; manufactured_item: boolean;
  lot_controlled: boolean; serial_controlled: boolean; status: string;
};

const blankProduct: ProductForm = {
  product_code: "", product_name: "", product_type: "GOODS", category_id: "", costing_method: "FIFO",
  stock_item: true, purchase_item: true, sales_item: true, manufactured_item: false,
  lot_controlled: false, serial_controlled: false, status: "ACTIVE",
};

const PRODUCT_HEADERS = ["product_code", "product_name", "category_code", "product_type", "costing_method", "stock_item", "purchase_item", "sales_item", "manufactured_item", "lot_controlled", "serial_controlled", "status"];

function boolValue(value: unknown, fallback: boolean) {
  if (typeof value === "boolean") return value;
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["true", "1", "yes", "y", "ya", "aktif"].includes(normalized)) return true;
  if (["false", "0", "no", "n", "tidak", "nonaktif"].includes(normalized)) return false;
  return fallback;
}

function base64FromFile(file: File) {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...Array.from(bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length))));
    }
    return btoa(binary);
  });
}

function inferMime(file: File) {
  if (file.type) return file.type;
  const extension = file.name.split(".").pop()?.toLowerCase();
  const mimeByExtension: Record<string, string> = {
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xls: "application/vnd.ms-excel", pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    doc: "application/msword", csv: "text/csv", txt: "text/plain", zip: "application/zip",
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
    mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
  };
  return mimeByExtension[extension || ""] || "";
}

function downloadProductTemplate() {
  const sheet = XLSX.utils.aoa_to_sheet([PRODUCT_HEADERS, ["PRD-001", "Contoh Produk", "HARDWARE", "GOODS", "FIFO", true, true, true, false, false, true, "ACTIVE"]]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Products");
  XLSX.writeFile(book, "template-master-produk.xlsx");
}

export default function InventoryClient() {
  const { user, userRole, isLoading: authLoading } = useAuth();
  const isAllowed = !authLoading && canAccessRoute({
    pathname: "/inventory",
    enabledModules: user?.enabled_modules,
    moduleAccessModes: user?.module_access_modes,
    delegatedModules: user?.delegated_modules,
    moduleAccess: user?.module_access,
    moduleAssignments: user?.module_assignments,
    permissionOverrides: user?.permission_overrides,
    activeRoleCode: user?.active_role_code,
    isSuperAdmin: userRole === "super_admin",
  });
  const [tab, setTab] = useState<TabKey>("overview");
  const [warehouseSubTab, setWarehouseSubTab] = useState<"warehouses" | "locations" | "virtual" | "categories" | "products" | "serials">("warehouses");
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<InventoryProductCategory[]>([]);
  const [warehouses, setWarehouses] = useState<InventoryWarehouse[]>([]);
  const [warehouseLocations, setWarehouseLocations] = useState<InventoryWarehouseLocation[]>([]);
  const [serials, setSerials] = useState<any[]>([]);
  const [documents, setDocuments] = useState<InventoryDocument[]>([]);
  const [productForm, setProductForm] = useState<ProductForm>(blankProduct);
  const [productFormOpen, setProductFormOpen] = useState(false);
  const [serialFormOpen, setSerialFormOpen] = useState(false);
  const [categoryForm, setCategoryForm] = useState({ category_code: "", category_name: "", serial_controlled: false });
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [editingWarehouseId, setEditingWarehouseId] = useState<string | null>(null);
  const [warehouseForm, setWarehouseForm] = useState({ warehouse_code: "", warehouse_name: "", warehouse_type: "STANDARD", status: "ACTIVE" });
  const [locationForm, setLocationForm] = useState({ warehouse_id: "", location_code: "", location_name: "", location_type: "BIN", quality_hold: false, active: true });
  const [serialForm, setSerialForm] = useState({ serial_number: "", product_id: "", current_location_id: "", status: "IN_STOCK" });
  const [documentMode, setDocumentMode] = useState<"FILE" | "LINK">("FILE");
  const [documentForm, setDocumentForm] = useState({ title: "", category: "GENERAL", description: "", external_url: "" });
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [productRows, serialRows, documentRows, categoryRows, warehouseRows, locationRows] = await Promise.all([loadInventoryProducts(), loadSerialNumbers(), loadInventoryDocuments(), loadInventoryProductCategories(), loadInventoryWarehouses(), loadInventoryWarehouseLocations()]);
      setProducts(productRows); setSerials(serialRows); setDocuments(documentRows); setCategories(categoryRows); setWarehouses(warehouseRows); setWarehouseLocations(locationRows);
    } catch (error: any) {
      toast.error(error?.response?.data?.detail || "Data inventori tidak dapat dimuat. Periksa akses modul Inventory.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { if (isAllowed) void reload(); }, [isAllowed, reload]);

  const isVirtualLoc = useCallback(
    (loc: any) =>
      Boolean(loc.is_virtual) ||
      String(loc.location_type || "").toUpperCase().startsWith("VIRTUAL") ||
      String(loc.location_purpose || "").toUpperCase() === "VIRTUAL",
    []
  );
  const physicalLocations = useMemo(() => warehouseLocations.filter((loc) => !isVirtualLoc(loc)), [warehouseLocations, isVirtualLoc]);
  const virtualLocations = useMemo(() => warehouseLocations.filter((loc) => isVirtualLoc(loc)), [warehouseLocations, isVirtualLoc]);

  const warehousesTable = useTablePagination(
    warehouses,
    useCallback((row, q) => `${row.warehouse_code} ${row.warehouse_name} ${row.warehouse_type} ${row.status}`.toLowerCase().includes(q), [])
  );
  const physicalLocationsTable = useTablePagination(
    physicalLocations,
    useCallback(
      (row, q) => {
        const wh = warehouses.find((item) => item.id === row.warehouse_id);
        return `${wh?.warehouse_code || ""} ${wh?.warehouse_name || ""} ${row.location_code} ${row.location_name} ${row.location_type}`.toLowerCase().includes(q);
      },
      [warehouses]
    )
  );
  const virtualLocationsTable = useTablePagination(
    virtualLocations,
    useCallback((row, q) => `${row.location_code} ${row.location_name} ${row.location_type}`.toLowerCase().includes(q), [])
  );
  const categoriesTable = useTablePagination(
    categories,
    useCallback((row, q) => `${row.category_code} ${row.category_name} ${row.status}`.toLowerCase().includes(q), [])
  );
  const productsTable = useTablePagination(
    products,
    useCallback(
      (row, q) => {
        const cat = categories.find((c) => c.id === row.category_id);
        return `${row.product_code} ${row.product_name} ${cat?.category_name || ""} ${row.product_type} ${row.status}`.toLowerCase().includes(q);
      },
      [categories]
    )
  );
  const serialsTable = useTablePagination(
    serials,
    useCallback(
      (row, q) => {
        const product = products.find((item) => String(item.id) === String(row.product_id));
        const loc = warehouseLocations.find((item) => item.id === row.current_location_id);
        return `${row.serial_number} ${product?.product_code || ""} ${product?.product_name || ""} ${loc?.location_code || ""} ${loc?.location_name || ""} ${row.status}`.toLowerCase().includes(q);
      },
      [products, warehouseLocations]
    )
  );
  const [fileTypeFilter, setFileTypeFilter] = useState<"ALL" | FileKind>("ALL");
  const [fileCategoryFilter, setFileCategoryFilter] = useState<string>("ALL");
  const fileKindCounts = useMemo(() => {
    const counts: Record<FileKind, number> = { DOCUMENT: 0, IMAGE: 0, AUDIO: 0, VIDEO: 0, LINK: 0, OTHER: 0 };
    for (const doc of documents) {
      if (fileCategoryFilter !== "ALL" && String(doc.category || "").toUpperCase() !== fileCategoryFilter) continue;
      counts[classifyInternalFile(doc)] += 1;
    }
    return counts;
  }, [documents, fileCategoryFilter]);
  const classifiedDocuments = useMemo(
    () =>
      documents.filter((doc) => {
        if (fileTypeFilter !== "ALL" && classifyInternalFile(doc) !== fileTypeFilter) return false;
        if (fileCategoryFilter !== "ALL" && String(doc.category || "").toUpperCase() !== fileCategoryFilter) return false;
        return true;
      }),
    [documents, fileTypeFilter, fileCategoryFilter]
  );
  const documentsTable = useTablePagination(
    classifiedDocuments,
    useCallback((row, q) => `${row.title} ${row.category} ${row.file_name} ${row.description || ""}`.toLowerCase().includes(q), [])
  );

  if (authLoading) return <div className="p-8 text-sm text-text-secondary">Memeriksa akses…</div>;
  if (!isAllowed) return <AccessDeniedState title="Akses Inventory dibutuhkan" description="Aktifkan modul Inventory & Stock untuk mengelola produk, nomor seri, dan dokumen internal." section="INVENTORY" />;

  const saveProduct = async () => {
    if (!productForm.product_code.trim() || !productForm.product_name.trim()) return toast.error("Kode dan nama produk wajib diisi.");
    setBusy(true);
    try {
      const payload = { ...productForm, product_code: productForm.product_code.trim(), product_name: productForm.product_name.trim() };
      await saveInventoryProduct(payload, editingProductId || undefined);
      toast.success(editingProductId ? "Produk diperbarui." : "Produk ditambahkan.");
      setProductForm(blankProduct); setEditingProductId(null); setProductFormOpen(false); await reload();
    } catch (error: any) { toast.error(error?.response?.data?.detail || "Produk tidak berhasil disimpan."); }
    finally { setBusy(false); }
  };

  const saveCategory = async () => {
    const code = categoryForm.category_code.trim().toUpperCase();
    const name = categoryForm.category_name.trim();
    if (!code || !name) return toast.error("Kode dan nama kategori wajib diisi.");
    setBusy(true);
    try {
      const category = await saveInventoryProductCategory({ ...categoryForm, category_code: code, category_name: name, status: "ACTIVE" });
      setCategoryForm({ category_code: "", category_name: "", serial_controlled: false });
      setProductForm((form) => ({ ...form, category_id: category.id, serial_controlled: category.serial_controlled }));
      toast.success("Kategori produk ditambahkan."); await reload();
    } catch (error: any) { toast.error(error?.response?.data?.detail || "Kategori tidak berhasil disimpan."); }
    finally { setBusy(false); }
  };

  const saveWarehouse = async () => {
    if (!warehouseForm.warehouse_code.trim() || !warehouseForm.warehouse_name.trim()) return toast.error("Kode dan nama gudang wajib diisi.");
    setBusy(true);
    try {
      await saveInventoryWarehouse({ ...warehouseForm, warehouse_code: warehouseForm.warehouse_code.trim().toUpperCase(), warehouse_name: warehouseForm.warehouse_name.trim() }, editingWarehouseId || undefined);
      setWarehouseForm({ warehouse_code: "", warehouse_name: "", warehouse_type: "STANDARD", status: "ACTIVE" }); setEditingWarehouseId(null);
      toast.success(editingWarehouseId ? "Gudang diperbarui." : "Gudang ditambahkan."); await reload();
    } catch (error: any) { toast.error(error?.response?.data?.detail || "Gudang tidak berhasil disimpan."); }
    finally { setBusy(false); }
  };

  const saveWarehouseLocation = async () => {
    if (!locationForm.warehouse_id || !locationForm.location_code.trim() || !locationForm.location_name.trim()) return toast.error("Gudang, kode, dan nama lokasi wajib diisi.");
    setBusy(true);
    try {
      await saveInventoryWarehouseLocation({ ...locationForm, location_code: locationForm.location_code.trim().toUpperCase(), location_name: locationForm.location_name.trim() });
      setLocationForm({ ...locationForm, location_code: "", location_name: "" }); toast.success("Lokasi gudang ditambahkan."); await reload();
    } catch (error: any) { toast.error(error?.response?.data?.detail || "Lokasi gudang tidak berhasil disimpan."); }
    finally { setBusy(false); }
  };

  const addCommonCategories = async () => {
    const presets = [
      { category_code: "HARDWARE", category_name: "Hardware", serial_controlled: true },
      { category_code: "SOFTWARE", category_name: "Software", serial_controlled: false },
      { category_code: "SERVICE", category_name: "Jasa", serial_controlled: false },
      { category_code: "GROCERIES", category_name: "Groceries", serial_controlled: false },
    ];
    const missing = presets.filter((preset) => !categories.some((category) => category.category_code.toLowerCase() === preset.category_code.toLowerCase()));
    if (!missing.length) return toast("Kategori umum sudah tersedia.");
    setBusy(true);
    try {
      for (const category of missing) await saveInventoryProductCategory({ ...category, status: "ACTIVE" });
      toast.success(`${missing.length} kategori umum ditambahkan.`); await reload();
    } catch (error: any) { toast.error(error?.response?.data?.detail || "Kategori umum tidak berhasil ditambahkan."); await reload(); }
    finally { setBusy(false); }
  };

  const selectProductCategory = (categoryId: string) => {
    const category = categories.find((item) => item.id === categoryId);
    setProductForm((form) => ({ ...form, category_id: categoryId, serial_controlled: category ? category.serial_controlled : form.serial_controlled }));
  };

  const startEditProduct = (product: any) => {
    setEditingProductId(String(product.id));
    setProductForm({ ...blankProduct, ...product, category_id: String(product.category_id || "") });
    setProductFormOpen(true);
  };

  const saveSerial = async () => {
    if (!serialForm.serial_number.trim() || !serialForm.product_id) return toast.error("Produk dan nomor seri wajib dipilih.");
    setBusy(true);
    try {
      await createSerialNumber({ ...serialForm, serial_number: serialForm.serial_number.trim() });
      toast.success("Nomor seri tersimpan di inventori."); setSerialForm({ serial_number: "", product_id: "", current_location_id: "", status: "IN_STOCK" }); await reload();
      setSerialFormOpen(false);
    } catch (error: any) { toast.error(error?.response?.data?.detail || "Nomor seri gagal disimpan. Pastikan nomor seri belum digunakan."); }
    finally { setBusy(false); }
  };

  const uploadDocument = async (file = documentFile, category = documentForm.category, title = documentForm.title, description = documentForm.description, externalUrl = documentForm.external_url): Promise<boolean> => {
    if (!title.trim()) { toast.error("Judul dokumen wajib diisi."); return false; }
    if (documentMode === "LINK" && !file) {
      const trimmedUrl = externalUrl.trim();
      if (!trimmedUrl) { toast.error("Link / URL wajib diisi."); return false; }
      try {
        const parsed = new URL(trimmedUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("Protocol invalid");
      } catch {
        toast.error("Format URL link tidak valid. Gunakan awalan http:// atau https://.");
        return false;
      }
      setBusy(true);
      try {
        await uploadInventoryDocument({ title: title.trim(), category, description, external_url: trimmedUrl });
        toast.success("Link disimpan di ruang data internal.");
        setDocumentForm({ title: "", category: "GENERAL", description: "", external_url: "" }); await reload();
        return true;
      } catch (error: any) { toast.error(error?.response?.data?.detail || "Link tidak berhasil disimpan."); }
      finally { setBusy(false); }
      return false;
    }

    if (!file) { toast.error("Pilih file terlebih dahulu."); return false; }
    if (file.size > 7 * 1024 * 1024) { toast.error("Ukuran file maksimum 7 MB."); return false; }
    setBusy(true);
    try {
      const content_base64 = await base64FromFile(file);
      await uploadInventoryDocument({ title: title.trim(), category, description, file_name: file.name, mime_type: inferMime(file), content_base64 });
      toast.success("Dokumen disimpan di ruang data internal.");
      setDocumentFile(null); setDocumentForm({ title: "", category: "GENERAL", description: "", external_url: "" }); await reload();
      return true;
    } catch (error: any) { toast.error(error?.response?.data?.detail || "Dokumen tidak berhasil diunggah."); }
    finally { setBusy(false); }
    return false;
  };

  const importProducts = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    if (file.size > 7 * 1024 * 1024) return toast.error("Ukuran XLSX maksimum 7 MB.");
    setBusy(true);
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error("Workbook tidak memiliki sheet.");
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: "", raw: false });
      const existingCodes = new Set(products.map((item) => String(item.product_code || "").trim().toLowerCase()));
      const seenCodes = new Set<string>();
      const prepared = rows.map((row) => {
        const normalized = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase().replace(/[\s-]+/g, "_").trim(), value]));
        const categoryKey = String(normalized.category_code ?? normalized.category_name ?? "").trim().toLowerCase();
        const category = categories.find((item) => item.category_code.toLowerCase() === categoryKey || item.category_name.toLowerCase() === categoryKey);
        const payload: ProductForm = {
          product_code: String(normalized.product_code ?? normalized.code ?? "").trim(),
          product_name: String(normalized.product_name ?? normalized.name ?? "").trim(),
          category_id: category?.id || "",
          product_type: String(normalized.product_type ?? "GOODS").trim().toUpperCase(),
          costing_method: String(normalized.costing_method ?? "FIFO").trim().toUpperCase(),
          stock_item: boolValue(normalized.stock_item, true), purchase_item: boolValue(normalized.purchase_item, true),
          sales_item: boolValue(normalized.sales_item, true), manufactured_item: boolValue(normalized.manufactured_item, false),
          lot_controlled: boolValue(normalized.lot_controlled, false), serial_controlled: boolValue(normalized.serial_controlled, category?.serial_controlled ?? false),
          status: String(normalized.status ?? "ACTIVE").trim().toUpperCase(),
        };
        return payload;
      }).filter((row) => row.product_code && row.product_name);
      const valid = prepared.filter((row) => {
        const code = row.product_code.toLowerCase();
        if (existingCodes.has(code) || seenCodes.has(code)) return false;
        seenCodes.add(code); return true;
      });
      if (!valid.length) throw new Error("Tidak ada produk baru yang valid. Pastikan kolom product_code dan product_name terisi.");
      const archived = await uploadDocument(file, "PRODUCT_IMPORT", `Impor produk — ${file.name}`, `File sumber impor produk (${valid.length} baris diproses).`);
      if (!archived) throw new Error("File sumber impor belum tersimpan; produk belum diubah.");
      let imported = 0; const errors: string[] = [];
      for (const row of valid) {
        try { await saveInventoryProduct(row); imported += 1; }
        catch (error: any) { errors.push(`${row.product_code}: ${error?.response?.data?.detail || "gagal"}`); }
      }
      await reload();
      toast.success(`${imported} produk berhasil diimpor${errors.length ? `; ${errors.length} baris gagal` : ""}. File sumber disimpan di Dokumen Internal.`);
      if (errors.length) toast.error(errors.slice(0, 3).join(" · "));
    } catch (error: any) { toast.error(error?.message || error?.response?.data?.detail || "File XLSX tidak dapat diproses."); }
    finally { setBusy(false); }
  };

  const handleDocumentPick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setDocumentFile(file);
    if (file && !documentForm.title) setDocumentForm((form) => ({ ...form, title: file.name.replace(/\.[^.]+$/, "") }));
  };

  const tabs: Array<{ id: TabKey; label: string; icon: typeof Package }> = [
    { id: "overview", label: "Ringkasan & Saldo Utama (K)", icon: Package },
    { id: "transfers", label: "Transfer Transit", icon: WarehouseIcon },
    { id: "reservations", label: "Reservasi & Alokasi", icon: Barcode },
    { id: "assets", label: "Kapitalisasi & Custodian Aset", icon: Archive },
    { id: "warehouse", label: `Master Gudang & Produk (${warehouses.length})`, icon: WarehouseIcon },
    { id: "files", label: `Berkas & Dokumen (${documents.length})`, icon: FolderOpen },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-[#DCE3EB] bg-white p-5 md:flex-row md:items-center md:justify-between">
        <div><p className="text-xs font-bold uppercase tracking-wide text-blue-700">Universal Inventory & Asset Management V2</p><h1 className="mt-1 text-xl font-extrabold text-[#172033]">Pusat Kendali Inventori, Gudang, Transfer Transit & Aset Tetap</h1><p className="mt-1 max-w-2xl text-sm text-text-secondary">Mendukung Canonical Stock Identity (K), FIFO/Moving Avg/Standard Cost, 3-Event Transit Transfer, 2-Stage Exclusive Reservation, Kapitalisasi Aset Idempoten, dan Rekonsiliasi Ledger.</p></div>
        <button onClick={() => void reload()} className="btn-ghost flex items-center gap-2 self-start text-xs md:self-auto"><RefreshCw size={14} /> Muat ulang</button>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[#DCE3EB]">
        {tabs.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => setTab(id)} className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-semibold ${tab === id ? "border-blue-700 text-blue-800" : "border-transparent text-text-secondary hover:text-text-primary"}`}><Icon size={15} />{label}</button>)}
      </div>

      {(tab === "overview" || tab === "transfers" || tab === "reservations" || tab === "assets") && (
        <UniversalInventoryV2Workspace mode={tab} onRefreshParent={() => void reload()} />
      )}

      {tab === "warehouse" && (() => {
        const subTabs = [
          { id: "warehouses" as const, label: `Data Gudang (${warehouses.length})` },
          { id: "locations" as const, label: `Lokasi & Rak Fisik (${physicalLocations.length})` },
          { id: "virtual" as const, label: `Lokasi Virtual & Transit (${virtualLocations.length})` },
          { id: "categories" as const, label: `Kategori Produk (${categories.length})` },
          { id: "products" as const, label: `Katalog Produk (${products.length})` },
          { id: "serials" as const, label: `Nomor Seri & Garansi (${serials.length})` },
        ];
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 rounded-xl border border-[#DCE3EB] bg-slate-50/70 p-2">
              {subTabs.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setWarehouseSubTab(st.id)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition-colors",
                    warehouseSubTab === st.id
                      ? "bg-[#163D64] text-white shadow-xs"
                      : "bg-white text-slate-600 border border-slate-200 hover:bg-blue-50 hover:text-[#0876CD]"
                  )}
                >
                  {st.label}
                </button>
              ))}
            </div>

            {warehouseSubTab === "warehouses" && (
              <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div><h2 className="text-sm font-bold">Data gudang</h2><p className="mt-1 text-xs text-text-secondary">Buat dan kelola gudang perusahaan. Lokasi rak, produk, dan nomor seri dipisahkan pada sub-tab masing-masing.</p></div>
                  <TableSearchBar
                    query={warehousesTable.query}
                    onQueryChange={warehousesTable.setQuery}
                    onSearchSubmit={warehousesTable.applySearch}
                    onReset={warehousesTable.resetSearch}
                    placeholder="Cari kode atau nama gudang..."
                    totalItems={warehouses.length}
                    filteredCount={warehousesTable.totalItems}
                    showSubmitButton={false}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_1.5fr_1fr_auto] sm:items-end">
                  <label className="text-xs font-medium">Kode gudang *<input className="input mt-1 w-full" value={warehouseForm.warehouse_code} onChange={(e) => setWarehouseForm({ ...warehouseForm, warehouse_code: e.target.value })} placeholder="WH-JKT" /></label>
                  <label className="text-xs font-medium">Nama gudang *<input className="input mt-1 w-full" value={warehouseForm.warehouse_name} onChange={(e) => setWarehouseForm({ ...warehouseForm, warehouse_name: e.target.value })} placeholder="Gudang Jakarta" /></label>
                  <label className="text-xs font-medium">Jenis gudang<select className="input mt-1 w-full" value={warehouseForm.warehouse_type} onChange={(e) => setWarehouseForm({ ...warehouseForm, warehouse_type: e.target.value })}><option value="STANDARD">Standar</option><option value="RETAIL">Retail</option><option value="TRANSIT">Transit</option><option value="SERVICE">Service</option></select></label>
                  <button onClick={() => void saveWarehouse()} disabled={busy} className="btn-primary flex items-center justify-center gap-1 text-xs">{editingWarehouseId ? <Save size={13} /> : <Plus size={13} />}{editingWarehouseId ? "Simpan" : "Tambah gudang"}</button>
                </div>
                {warehousesTable.paginatedItems.length > 0 ? (
                  <>
                    <div className="mt-4 overflow-auto rounded-lg border border-slate-200"><table className="w-full min-w-[620px] border-collapse text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-text-secondary"><tr>{["Kode Gudang", "Nama Gudang", "Jenis", "Status", "Aksi"].map((label) => <th key={label} className={cn("border-b border-r border-slate-200 px-3 py-2.5 font-semibold last:border-r-0", label === "Status" && "text-center", label === "Aksi" && "text-right")}>{label}</th>)}</tr></thead><tbody>{warehousesTable.paginatedItems.map((warehouse, index) => <tr key={warehouse.id} className={cn("transition-colors hover:bg-blue-50/70", index % 2 ? "bg-slate-50/70" : "bg-white")}><td className="border-b border-r border-slate-200 px-3 py-2.5 font-mono font-semibold last:border-r-0">{warehouse.warehouse_code}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 font-medium text-text-primary last:border-r-0">{warehouse.warehouse_name}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 text-text-secondary last:border-r-0">{warehouse.warehouse_type}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 text-center last:border-r-0"><span className="rounded-full bg-blue-50 px-2 py-0.5 text-2xs font-semibold text-blue-700">{warehouse.status}</span></td><td className="border-b border-slate-200 px-3 py-2.5 text-right"><button onClick={() => { setEditingWarehouseId(warehouse.id); setWarehouseForm({ warehouse_code: warehouse.warehouse_code, warehouse_name: warehouse.warehouse_name, warehouse_type: warehouse.warehouse_type, status: warehouse.status }); }} className="font-semibold text-blue-700 hover:underline">Ubah</button></td></tr>)}</tbody></table></div>
                    <TablePagination page={warehousesTable.page} totalPages={warehousesTable.totalPages} pageSize={warehousesTable.pageSize} totalItems={warehousesTable.totalItems} onPageChange={warehousesTable.setPage} onPageSizeChange={warehousesTable.setPageSize} />
                  </>
                ) : (
                  <Empty>{warehouses.length ? "Tidak ada gudang yang cocok dengan pencarian." : "Belum ada data gudang."}</Empty>
                )}
              </section>
            )}

            {warehouseSubTab === "locations" && (
              <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div><h2 className="text-sm font-bold">Lokasi / rak gudang fisik</h2><p className="mt-1 text-xs text-text-secondary">Atur area atau bin fisik untuk penempatan barang di dalam gudang (lokasi virtual dipisahkan di sub-tab Lokasi Virtual).</p></div>
                  <TableSearchBar
                    query={physicalLocationsTable.query}
                    onQueryChange={physicalLocationsTable.setQuery}
                    onSearchSubmit={physicalLocationsTable.applySearch}
                    onReset={physicalLocationsTable.resetSearch}
                    placeholder="Cari gudang, kode, atau nama rak..."
                    totalItems={physicalLocations.length}
                    filteredCount={physicalLocationsTable.totalItems}
                    showSubmitButton={false}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_1fr_auto] lg:items-end">
                  <div className="text-xs font-medium">
                    <span className="mb-1 block">Gudang *</span>
                    <SearchableSelect
                      value={locationForm.warehouse_id}
                      onChange={(val) => setLocationForm({ ...locationForm, warehouse_id: val })}
                      placeholder="Pilih gudang..."
                      searchPlaceholder="Cari kode atau nama gudang..."
                      options={warehouses.filter((warehouse) => warehouse.status === "ACTIVE").map((warehouse) => ({
                        value: warehouse.id,
                        label: `${warehouse.warehouse_code} · ${warehouse.warehouse_name}`,
                        sublabel: warehouse.warehouse_type,
                      }))}
                    />
                  </div>
                  <label className="text-xs font-medium">Kode lokasi *<input className="input mt-1 w-full" value={locationForm.location_code} onChange={(e) => setLocationForm({ ...locationForm, location_code: e.target.value })} placeholder="A-01-01" /></label>
                  <label className="text-xs font-medium">Nama lokasi *<input className="input mt-1 w-full" value={locationForm.location_name} onChange={(e) => setLocationForm({ ...locationForm, location_name: e.target.value })} placeholder="Rak A, tingkat 1" /></label>
                  <label className="text-xs font-medium">Jenis<select className="input mt-1 w-full" value={locationForm.location_type} onChange={(e) => setLocationForm({ ...locationForm, location_type: e.target.value })}><option value="BIN">Rak / Bin</option><option value="RECEIVING">Penerimaan</option><option value="SHIPPING">Pengiriman</option><option value="STAGING">Transit</option></select></label>
                  <button onClick={() => void saveWarehouseLocation()} disabled={busy || !warehouses.length} className="btn-primary flex items-center justify-center gap-1 text-xs"><Plus size={13} />Tambah lokasi</button>
                </div>
                {physicalLocationsTable.paginatedItems.length > 0 ? (
                  <>
                    <div className="mt-4 overflow-auto rounded-lg border border-slate-200"><table className="w-full min-w-[700px] border-collapse text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-text-secondary"><tr>{["Gudang", "Kode Lokasi", "Nama Lokasi", "Jenis", "Kontrol"].map((label) => <th key={label} className={cn("border-b border-r border-slate-200 px-3 py-2.5 font-semibold last:border-r-0", label === "Kontrol" && "text-center")}>{label}</th>)}</tr></thead><tbody>{physicalLocationsTable.paginatedItems.map((location, index) => { const warehouse = warehouses.find((item) => item.id === location.warehouse_id); return <tr key={location.id} className={cn("transition-colors hover:bg-blue-50/70", index % 2 ? "bg-slate-50/70" : "bg-white")}><td className="border-b border-r border-slate-200 px-3 py-2.5 font-medium text-text-primary last:border-r-0">{warehouse?.warehouse_name || "Gudang"}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 font-mono font-semibold last:border-r-0">{location.location_code}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 last:border-r-0">{location.location_name}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 text-text-secondary last:border-r-0">{location.location_type}</td><td className="border-b border-slate-200 px-3 py-2.5 text-center">{location.quality_hold ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-2xs font-semibold text-amber-800">Quality hold</span> : <span className="text-text-secondary">—</span>}</td></tr>; })}</tbody></table></div>
                    <TablePagination page={physicalLocationsTable.page} totalPages={physicalLocationsTable.totalPages} pageSize={physicalLocationsTable.pageSize} totalItems={physicalLocationsTable.totalItems} onPageChange={physicalLocationsTable.setPage} onPageSizeChange={physicalLocationsTable.setPageSize} />
                  </>
                ) : (
                  <Empty>{physicalLocations.length ? "Tidak ada lokasi rak yang cocok dengan pencarian." : "Belum ada lokasi rak fisik."}</Empty>
                )}
              </section>
            )}

            {warehouseSubTab === "virtual" && (
              <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div><h2 className="text-sm font-bold">Lokasi virtual counterpart &amp; transit</h2><p className="mt-1 text-xs text-text-secondary">Lokasi virtual sistem (VIRT-VENDOR, VIRT-CUSTOMER, VIRT-INVENTORY_LOSS, VIRTUAL_TRANSIT) untuk pencatatan double-entry ledger dan transfer antar gudang.</p></div>
                  <TableSearchBar
                    query={virtualLocationsTable.query}
                    onQueryChange={virtualLocationsTable.setQuery}
                    onSearchSubmit={virtualLocationsTable.applySearch}
                    onReset={virtualLocationsTable.resetSearch}
                    placeholder="Cari lokasi virtual..."
                    totalItems={virtualLocations.length}
                    filteredCount={virtualLocationsTable.totalItems}
                    showSubmitButton={false}
                  />
                </div>
                {virtualLocationsTable.paginatedItems.length > 0 ? (
                  <>
                    <div className="overflow-auto rounded-lg border border-slate-200"><table className="w-full min-w-[620px] border-collapse text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-text-secondary"><tr>{["Kode Lokasi", "Nama Lokasi Virtual", "Jenis", "Status"].map((label) => <th key={label} className={cn("border-b border-r border-slate-200 px-3 py-2.5 font-semibold last:border-r-0", label === "Status" && "text-center")}>{label}</th>)}</tr></thead><tbody>{virtualLocationsTable.paginatedItems.map((location, index) => <tr key={location.id} className={cn("transition-colors hover:bg-blue-50/70", index % 2 ? "bg-slate-50/70" : "bg-white")}><td className="border-b border-r border-slate-200 px-3 py-2.5 font-mono font-semibold text-[#0876CD] last:border-r-0">{location.location_code}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 last:border-r-0">{location.location_name}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 text-text-secondary last:border-r-0">{location.location_type}</td><td className="border-b border-slate-200 px-3 py-2.5 text-center"><span className="rounded-full bg-indigo-50 px-2 py-0.5 text-2xs font-semibold text-indigo-700">{location.active ? "ACTIVE" : "INACTIVE"}</span></td></tr>)}</tbody></table></div>
                    <TablePagination page={virtualLocationsTable.page} totalPages={virtualLocationsTable.totalPages} pageSize={virtualLocationsTable.pageSize} totalItems={virtualLocationsTable.totalItems} onPageChange={virtualLocationsTable.setPage} onPageSizeChange={virtualLocationsTable.setPageSize} />
                  </>
                ) : (
                  <Empty>{virtualLocations.length ? "Tidak ada lokasi virtual yang cocok." : "Belum ada lokasi virtual yang terbuat."}</Empty>
                )}
              </section>
            )}

            {warehouseSubTab === "categories" && (
              <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div><h2 className="text-sm font-bold">Kategori produk dinamis</h2><p className="mt-1 text-xs text-text-secondary">Gunakan kategori umum atau buat sendiri. Hardware memakai kontrol serial sebagai nilai awal; kategori lain dapat diatur sesuai kebutuhan.</p></div>
                  <div className="flex flex-wrap items-center gap-2">
                    <TableSearchBar
                      query={categoriesTable.query}
                      onQueryChange={categoriesTable.setQuery}
                      onSearchSubmit={categoriesTable.applySearch}
                      onReset={categoriesTable.resetSearch}
                      placeholder="Cari kode atau nama kategori..."
                      totalItems={categories.length}
                      filteredCount={categoriesTable.totalItems}
                      showSubmitButton={false}
                    />
                    <button type="button" onClick={() => void addCommonCategories()} disabled={busy} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 transition hover:bg-blue-100 disabled:opacity-50"><Plus size={13}/>Tambah kategori umum</button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_1.5fr_auto_auto] sm:items-end">
                  <label className="text-xs font-medium">Kode kategori<input className="input mt-1 w-full" maxLength={100} placeholder="HARDWARE" value={categoryForm.category_code} onChange={(e) => setCategoryForm({ ...categoryForm, category_code: e.target.value })} /></label>
                  <label className="text-xs font-medium">Nama kategori<input className="input mt-1 w-full" maxLength={150} placeholder="Hardware" value={categoryForm.category_name} onChange={(e) => setCategoryForm({ ...categoryForm, category_name: e.target.value })} /></label>
                  <label className="inline-flex items-center gap-2 pb-2 text-xs"><input type="checkbox" checked={categoryForm.serial_controlled} onChange={(e) => setCategoryForm({ ...categoryForm, serial_controlled: e.target.checked })} /> Serial aktif secara default</label>
                  <button onClick={() => void saveCategory()} disabled={busy} className="btn-primary flex items-center justify-center gap-1 text-xs"><Plus size={13} /> Tambah kategori</button>
                </div>
                {categoriesTable.paginatedItems.length > 0 ? (
                  <>
                    <div className="mt-4 overflow-auto rounded-lg border border-slate-200"><table className="w-full min-w-[620px] border-collapse text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-text-secondary"><tr>{["Kode Kategori", "Nama Kategori", "Serial Default", "Status"].map((label) => <th key={label} className={cn("border-b border-r border-slate-200 px-3 py-2.5 font-semibold last:border-r-0", ["Serial Default", "Status"].includes(label) && "text-center")}>{label}</th>)}</tr></thead><tbody>{categoriesTable.paginatedItems.map((category, index) => <tr key={category.id} className={cn("transition-colors hover:bg-blue-50/70", index % 2 ? "bg-slate-50/70" : "bg-white")}><td className="border-b border-r border-slate-200 px-3 py-2.5 font-mono font-semibold last:border-r-0">{category.category_code}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 font-medium text-text-primary last:border-r-0">{category.category_name}</td><td className="border-b border-r border-slate-200 px-3 py-2.5 text-center last:border-r-0">{category.serial_controlled ? "Ya" : "Tidak"}</td><td className="border-b border-slate-200 px-3 py-2.5 text-center"><span className={cn("rounded-full px-2 py-0.5 text-2xs font-semibold", category.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600")}>{category.status}</span></td></tr>)}</tbody></table></div>
                    <TablePagination page={categoriesTable.page} totalPages={categoriesTable.totalPages} pageSize={categoriesTable.pageSize} totalItems={categoriesTable.totalItems} onPageChange={categoriesTable.setPage} onPageSizeChange={categoriesTable.setPageSize} />
                  </>
                ) : (
                  <Empty>{categories.length ? "Tidak ada kategori yang cocok dengan pencarian." : "Belum ada kategori produk."}</Empty>
                )}
              </section>
            )}

            {warehouseSubTab === "products" && (
              <div className="space-y-4">
                {productFormOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) { setProductFormOpen(false); setEditingProductId(null); setProductForm(blankProduct); } }}>
                <section className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#DCE3EB] bg-white p-5 shadow-2xl">
                  <div className="mb-3 flex items-center justify-between gap-3"><div><h2 className="text-sm font-bold">{editingProductId ? "Ubah produk" : "Tambah produk"}</h2><p className="mt-1 text-xs text-text-secondary">Isi katalog satu per satu atau impor banyak produk dengan XLSX.</p></div><button type="button" aria-label="Tutup" onClick={() => { setProductFormOpen(false); setEditingProductId(null); setProductForm(blankProduct); }} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-600"><X size={16}/></button></div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <label className="text-xs font-medium">Kode produk *<input className="input mt-1 w-full" value={productForm.product_code} onChange={(e) => setProductForm({ ...productForm, product_code: e.target.value })} /></label>
                    <label className="text-xs font-medium">Nama produk *<input className="input mt-1 w-full" value={productForm.product_name} onChange={(e) => setProductForm({ ...productForm, product_name: e.target.value })} /></label>
                    <div className="text-xs font-medium">
                      <span className="mb-1 block">Kategori</span>
                      <SearchableSelect
                        value={productForm.category_id}
                        onChange={(val) => selectProductCategory(val)}
                        placeholder="Tanpa kategori"
                        emptyOptionLabel="Tanpa kategori"
                        searchPlaceholder="Cari kategori..."
                        options={categories.filter((category) => category.status === "ACTIVE").map((category) => ({
                          value: category.id,
                          label: `${category.category_name} (${category.category_code})`,
                          sublabel: category.serial_controlled ? "Serial default aktif" : undefined,
                        }))}
                      />
                    </div>
                    <label className="text-xs font-medium">Tipe<select className="input mt-1 w-full" value={productForm.product_type} onChange={(e) => setProductForm({ ...productForm, product_type: e.target.value })}><option value="GOODS">Barang</option><option value="SERVICE">Jasa</option><option value="RAW_MATERIAL">Bahan baku</option><option value="FINISHED_GOOD">Barang jadi</option></select></label>
                    <label className="text-xs font-medium">Metode biaya<select className="input mt-1 w-full" value={productForm.costing_method} onChange={(e) => setProductForm({ ...productForm, costing_method: e.target.value })}><option value="FIFO">FIFO</option><option value="WEIGHTED_AVERAGE">Rata-rata tertimbang</option><option value="STANDARD">Biaya standar</option></select></label>
                    <label className="text-xs font-medium">Status<select className="input mt-1 w-full" value={productForm.status} onChange={(e) => setProductForm({ ...productForm, status: e.target.value })}><option value="ACTIVE">Aktif</option><option value="INACTIVE">Nonaktif</option></select></label>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:col-span-2 lg:col-span-3">{(["stock_item", "purchase_item", "sales_item", "manufactured_item", "lot_controlled", "serial_controlled"] as const).map((key) => <label key={key} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={productForm[key]} onChange={(e) => setProductForm({ ...productForm, [key]: e.target.checked })} />{{ stock_item: "Barang stok", purchase_item: "Dapat dibeli", sales_item: "Dapat dijual", manufactured_item: "Diproduksi", lot_controlled: "Kontrol lot", serial_controlled: "Kontrol serial" }[key]}</label>)}</div>
                  </div>
                  <div className="mt-3 flex gap-2"><button onClick={() => void saveProduct()} disabled={busy} className="btn-primary flex items-center gap-1 text-xs"><Save size={13} />{busy ? "Menyimpan…" : editingProductId ? "Simpan perubahan" : "Tambah produk"}</button>{editingProductId && <button onClick={() => { setEditingProductId(null); setProductForm(blankProduct); }} className="btn-ghost text-xs">Batal ubah</button>}</div>
                </section>
                </div>}
                <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold">Katalog produk</h2>
                    <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={downloadProductTemplate} className="btn-ghost flex h-9 items-center gap-1 text-xs"><Download size={13} /> Template XLSX</button>
                    <label className={`btn-ghost flex h-9 cursor-pointer items-center gap-1 text-xs ${busy ? "pointer-events-none opacity-50" : ""}`}><Upload size={13} /> Impor XLSX<input className="hidden" type="file" accept=".xlsx,.xls" onChange={(event) => void importProducts(event)} /></label>
                    <TableSearchBar
                      query={productsTable.query}
                      onQueryChange={productsTable.setQuery}
                      onSearchSubmit={productsTable.applySearch}
                      onReset={productsTable.resetSearch}
                      placeholder="Cari kode, nama, atau kategori..."
                      totalItems={products.length}
                      filteredCount={productsTable.totalItems}
                      showSubmitButton={false}
                    />
                    <button type="button" onClick={() => { setEditingProductId(null); setProductForm(blankProduct); setProductFormOpen(true); }} className="btn-primary inline-flex h-9 items-center gap-1.5 text-xs"><Plus size={13}/>Tambah produk</button>
                    </div>
                  </div>
                  {loading ? <Loading /> : (
                    <>
                      <div className="overflow-auto rounded-lg border border-slate-200"><table className="w-full border-collapse text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-text-secondary"><tr>{["Kode", "Produk", "Kategori", "Tipe", "Kontrol", "Status", "Aksi"].map((label) => <th key={label} className={cn("border-b border-r border-slate-200 p-2.5 font-semibold last:border-r-0", ["Kontrol", "Status"].includes(label) && "text-center", label === "Aksi" && "text-right")}>{label}</th>)}</tr></thead><tbody>{productsTable.paginatedItems.map((product, index) => <tr key={product.id} className={cn("transition-colors hover:bg-blue-50/70", index % 2 ? "bg-slate-50/70" : "bg-white")}><td className="border-b border-r border-slate-200 p-2.5 font-mono last:border-r-0">{product.product_code}</td><td className="border-b border-r border-slate-200 p-2.5 font-semibold last:border-r-0">{product.product_name}</td><td className="border-b border-r border-slate-200 p-2.5 last:border-r-0">{categories.find((category) => category.id === product.category_id)?.category_name || "—"}</td><td className="border-b border-r border-slate-200 p-2.5 last:border-r-0">{product.product_type}</td><td className="border-b border-r border-slate-200 p-2.5 text-center last:border-r-0">{product.serial_controlled ? "Serial" : "—"}{product.lot_controlled ? " · Lot" : ""}</td><td className="border-b border-r border-slate-200 p-2.5 text-center last:border-r-0">{product.status}</td><td className="border-b border-slate-200 p-2.5 text-right"><button onClick={() => startEditProduct(product)} className="font-semibold text-blue-700 hover:underline">Ubah</button></td></tr>)}</tbody></table>{!productsTable.paginatedItems.length && <Empty>Tidak ada produk ditemukan.</Empty>}</div>
                      <TablePagination page={productsTable.page} totalPages={productsTable.totalPages} pageSize={productsTable.pageSize} totalItems={productsTable.totalItems} onPageChange={productsTable.setPage} onPageSizeChange={productsTable.setPageSize} />
                    </>
                  )}
                </section>
              </div>
            )}

            {warehouseSubTab === "serials" && (
              <div className="space-y-4">
                {serialFormOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setSerialFormOpen(false); }}>
                <section className="w-full max-w-2xl rounded-2xl border border-[#DCE3EB] bg-white p-5 shadow-2xl">
                  <div className="flex items-center justify-between gap-3"><div><h2 className="text-sm font-bold">Tambah Nomor Seri &amp; Garansi</h2><p className="mt-1 text-xs leading-5 text-text-secondary">Catat serial produk agar dapat digunakan saat pemeriksaan garansi.</p></div><button type="button" aria-label="Tutup" onClick={() => setSerialFormOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-600"><X size={16}/></button></div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="text-xs font-medium">
                      <span className="mb-1 block">Produk *</span>
                      <SearchableSelect
                        value={serialForm.product_id}
                        onChange={(val) => setSerialForm({ ...serialForm, product_id: val })}
                        placeholder="Pilih produk berserial..."
                        searchPlaceholder="Cari kode atau nama produk..."
                        options={products.filter((product) => product.serial_controlled).map((product) => ({
                          value: String(product.id),
                          label: `${product.product_code} · ${product.product_name}`,
                          sublabel: product.product_type,
                        }))}
                      />
                    </div>
                    <label className="text-xs font-medium">Nomor seri *<input className="input mt-1 w-full" value={serialForm.serial_number} onChange={(e) => setSerialForm({ ...serialForm, serial_number: e.target.value })} placeholder="Contoh: SN-2026-0001" /></label>
                    <div className="text-xs font-medium">
                      <span className="mb-1 block">Lokasi gudang</span>
                      <SearchableSelect
                        value={serialForm.current_location_id}
                        onChange={(val) => setSerialForm({ ...serialForm, current_location_id: val })}
                        placeholder="Belum ditempatkan"
                        emptyOptionLabel="Belum ditempatkan"
                        searchPlaceholder="Cari gudang atau kode rak..."
                        options={physicalLocations.filter((location) => location.active).map((location) => {
                          const warehouse = warehouses.find((item) => item.id === location.warehouse_id);
                          return {
                            value: location.id,
                            label: `${warehouse?.warehouse_code || "WH"} · ${location.location_code} · ${location.location_name}`,
                            sublabel: warehouse?.warehouse_name,
                          };
                        })}
                      />
                    </div>
                    <button type="button" onClick={() => void saveSerial()} disabled={busy} className="btn-primary mt-auto flex items-center justify-center gap-1 text-xs"><Save size={13} /> Simpan</button>
                  </div>
                </section>
                </div>}
                <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold">Daftar nomor seri</h2>
                    <div className="flex flex-wrap items-center gap-2">
                    <TableSearchBar
                      query={serialsTable.query}
                      onQueryChange={serialsTable.setQuery}
                      onSearchSubmit={serialsTable.applySearch}
                      onReset={serialsTable.resetSearch}
                      placeholder="Cari serial, produk, atau lokasi..."
                      totalItems={serials.length}
                      filteredCount={serialsTable.totalItems}
                      showSubmitButton={false}
                    />
                    <button type="button" onClick={() => setSerialFormOpen(true)} className="btn-primary inline-flex h-9 items-center gap-1.5 whitespace-nowrap text-xs"><Plus size={13}/>Tambah Nomor Seri &amp; Garansi</button>
                    </div>
                  </div>
                  {loading ? <Loading /> : (
                    <>
                      <div className="overflow-auto rounded-lg border border-slate-200"><table className="w-full border-collapse text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-text-secondary"><tr>{["Nomor seri", "Produk", "Status", "Lokasi"].map((label) => <th key={label} className={cn("border-b border-r border-slate-200 p-2.5 font-semibold last:border-r-0", label === "Status" && "text-center")}>{label}</th>)}</tr></thead><tbody>{serialsTable.paginatedItems.map((serial, index) => { const product = products.find((item) => String(item.id) === String(serial.product_id)); const location = warehouseLocations.find((item) => item.id === serial.current_location_id); return <tr key={serial.id} className={cn("transition-colors hover:bg-blue-50/70", index % 2 ? "bg-slate-50/70" : "bg-white")}><td className="border-b border-r border-slate-200 p-2.5 font-mono font-semibold last:border-r-0">{serial.serial_number}</td><td className="border-b border-r border-slate-200 p-2.5 last:border-r-0">{product?.product_code || "—"} · {product?.product_name || "Produk tidak ditemukan"}</td><td className="border-b border-r border-slate-200 p-2.5 text-center last:border-r-0">{serial.status}</td><td className="border-b border-slate-200 p-2.5">{location ? `${location.location_code} · ${location.location_name}` : "—"}</td></tr>; })}</tbody></table>{!serialsTable.paginatedItems.length && <Empty>Belum ada nomor seri.</Empty>}</div>
                      <TablePagination page={serialsTable.page} totalPages={serialsTable.totalPages} pageSize={serialsTable.pageSize} totalItems={serialsTable.totalItems} onPageChange={serialsTable.setPage} onPageSizeChange={serialsTable.setPageSize} />
                    </>
                  )}
                </section>
              </div>
            )}
          </div>
        );
      })()}

      {tab === "files" && <>
        <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">Unggah file atau simpan link internal</h2>
              <p className="mt-1 text-xs leading-5 text-text-secondary">Kelola dokumen, spreadsheet, gambar, video, audio, ZIP (maks. 7 MB), atau simpan link/URL eksternal dalam ruang data per company.</p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setDocumentMode("FILE")}
                className={cn("inline-flex items-center gap-1 rounded-md px-3 py-1 font-medium transition-colors", documentMode === "FILE" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
              >
                <Upload size={12} /> Unggah File
              </button>
              <button
                type="button"
                onClick={() => setDocumentMode("LINK")}
                className={cn("inline-flex items-center gap-1 rounded-md px-3 py-1 font-medium transition-colors", documentMode === "LINK" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
              >
                <Link2 size={12} /> Simpan Link
              </button>
            </div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-medium">Judul *<input className="input mt-1 w-full" value={documentForm.title} onChange={(e) => setDocumentForm({ ...documentForm, title: e.target.value })} /></label>
            <div className="text-xs font-medium">
              <span className="mb-1 block">Kategori</span>
              <SearchableSelect
                value={documentForm.category}
                onChange={(val) => setDocumentForm({ ...documentForm, category: val })}
                placeholder="Pilih kategori file..."
                searchPlaceholder="Cari kategori..."
                options={INTERNAL_FILE_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
              />
            </div>
            {documentMode === "FILE" ? (
              <>
                <label className="text-xs font-medium">Pilih file *<input className="input mt-1 w-full" type="file" accept=".xlsx,.xls,.pdf,.docx,.doc,.csv,.txt,.zip,.jpg,.jpeg,.png,.webp,.gif,.mp4,.webm,.mov,.mp3,.wav,.ogg" onChange={handleDocumentPick} /></label>
                <div className="flex items-end"><button onClick={() => void uploadDocument()} disabled={busy || !documentFile} className="btn-primary flex w-full items-center justify-center gap-1 text-xs"><Upload size={13} /> Unggah ke Data Internal</button></div>
              </>
            ) : (
              <>
                <label className="text-xs font-medium">Link / URL *<input className="input mt-1 w-full" type="url" placeholder="https://drive.google.com/..." value={documentForm.external_url} onChange={(e) => setDocumentForm({ ...documentForm, external_url: e.target.value })} /></label>
                <div className="flex items-end"><button onClick={() => void uploadDocument()} disabled={busy || !documentForm.external_url.trim()} className="btn-primary flex w-full items-center justify-center gap-1 text-xs"><Link2 size={13} /> Simpan Link ke Data Internal</button></div>
              </>
            )}
            <label className="text-xs font-medium sm:col-span-2 lg:col-span-4">Keterangan<textarea className="input mt-1 w-full" rows={2} maxLength={2000} value={documentForm.description} onChange={(e) => setDocumentForm({ ...documentForm, description: e.target.value })} /></label>
          </div>
        </section>
        <section className="rounded-xl border border-[#DCE3EB] bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold">Ruang file internal</h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter kategori file internal"
                value={fileCategoryFilter}
                onChange={(e) => { setFileCategoryFilter(e.target.value); documentsTable.setPage(1); }}
                className="input h-9 min-w-[170px] text-xs"
              >
                <option value="ALL">Semua kategori</option>
                {INTERNAL_FILE_CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>{cat.label}</option>
                ))}
              </select>
              <TableSearchBar
                query={documentsTable.query}
                onQueryChange={documentsTable.setQuery}
                onSearchSubmit={documentsTable.applySearch}
                onReset={documentsTable.resetSearch}
                placeholder="Cari judul, kategori, atau nama file..."
                totalItems={classifiedDocuments.length}
                filteredCount={documentsTable.totalItems}
                showSubmitButton={false}
              />
            </div>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-3 text-xs">
            <button
              type="button"
              onClick={() => { setFileTypeFilter("ALL"); documentsTable.setPage(1); }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold transition-colors",
                fileTypeFilter === "ALL" ? "border-[#0876CD] bg-[#E7F2FF] text-[#163D64]" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              )}
            >
              Semua <span className="rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-bold">{documents.length}</span>
            </button>
            {(["DOCUMENT", "IMAGE", "AUDIO", "VIDEO", "LINK", "OTHER"] as FileKind[]).map((kind) => {
              const meta = FILE_KIND_META[kind];
              const count = fileKindCounts[kind];
              const active = fileTypeFilter === kind;
              const KindIcon = kind === "DOCUMENT" ? FileText : kind === "IMAGE" ? FileImage : kind === "AUDIO" ? FileAudio : kind === "VIDEO" ? FileVideo : kind === "LINK" ? Link2 : Archive;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => { setFileTypeFilter(kind); documentsTable.setPage(1); }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold transition-colors",
                    active ? "border-[#0876CD] bg-[#E7F2FF] text-[#163D64]" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  <KindIcon size={13} />
                  <span>{meta.label}</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{count}</span>
                </button>
              );
            })}
          </div>
          {loading ? <Loading /> : documentsTable.paginatedItems.length ? (
            <>
              <div className="divide-y divide-slate-100">{documentsTable.paginatedItems.map((document) => <DocumentRow key={document.id} document={document} onDownload={() => void downloadInventoryDocument(document.id, document.file_name).catch(() => toast.error("File tidak dapat diunduh."))} />)}</div>
              <TablePagination page={documentsTable.page} totalPages={documentsTable.totalPages} pageSize={documentsTable.pageSize} totalItems={documentsTable.totalItems} onPageChange={documentsTable.setPage} onPageSizeChange={documentsTable.setPageSize} />
            </>
          ) : (
            <Empty>{documents.length ? "Tidak ada file yang cocok dengan klasifikasi atau pencarian." : "Belum ada file yang diunggah."}</Empty>
          )}
        </section>
      </>}
    </div>
  );
}

function DocumentRow({ document, onDownload }: { document: InventoryDocument; onDownload: () => void }) {
  const kind = classifyInternalFile(document);
  const meta = FILE_KIND_META[kind];
  const isLink = kind === "LINK";
  const rawUrl = document.external_url || document.file_name;
  const safeHref = isLink && /^https?:\/\//i.test(rawUrl) ? rawUrl : null;
  const Icon = isLink ? Link2
    : kind === "VIDEO" ? FileVideo
      : kind === "IMAGE" ? FileImage
        : kind === "AUDIO" ? FileAudio
          : document.mime_type.includes("sheet") || document.mime_type.includes("excel") || document.mime_type.includes("csv") ? FileSpreadsheet
            : kind === "OTHER" ? Archive : FileText;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className={`rounded-lg p-2 ${meta.iconBgClass}`}><Icon size={16} /></span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-xs font-semibold">{document.title}</p>
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}>
              {meta.label}
            </span>
          </div>
          <p className="truncate text-2xs text-text-secondary">
            {rawUrl} · {INTERNAL_FILE_CATEGORY_LABEL[String(document.category || "").toUpperCase()] || document.category} · {isLink ? "Tautan" : `${Math.max(1, Math.round(Number(document.file_size) / 1024))} KB`} · {new Date(document.created_at).toLocaleDateString("id-ID")}
          </p>
          {document.description && <p className="mt-0.5 truncate text-2xs text-text-secondary">{document.description}</p>}
        </div>
      </div>
      {safeHref ? (
        <a href={safeHref} target="_blank" rel="noopener noreferrer" className="btn-ghost inline-flex items-center gap-1 text-xs">
          <ExternalLink size={13} /> Buka Link
        </a>
      ) : (
        <button onClick={onDownload} className="btn-ghost inline-flex items-center gap-1 text-xs"><Download size={13} /> Unduh</button>
      )}
    </div>
  );
}

function Loading() { return <div className="flex items-center gap-2 py-8 text-sm text-text-secondary"><LoaderCircle size={16} className="animate-spin" /> Memuat data…</div>; }
function Empty({ children }: { children: React.ReactNode }) { return <div className="py-7 text-center text-xs text-text-secondary">{children}</div>; }
