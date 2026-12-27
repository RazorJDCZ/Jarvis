import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FileText, Plus, Save, Trash2, Upload } from "lucide-react";
import { documentsApi } from "../../services/appa";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, PageHeader, TextArea, useToast } from "../../components/ui";
import type { LocalDocument } from "../../types/appa";

const textExtensions = new Set(["txt", "md", "markdown", "csv", "json", "js", "ts", "tsx", "jsx", "py", "rs", "html", "css", "sql", "log"]);

function extensionOf(name: string) {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

export function DocumentsPage() {
  const [documents, setDocuments] = useState<LocalDocument[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileType, setFileType] = useState("text/plain");
  const [content, setContent] = useState("");
  const [notes, setNotes] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const toast = useToast();

  useEffect(() => {
    load();
  }, []);

  const selected = useMemo(() => documents.find((document) => document.id === selectedId) ?? null, [documents, selectedId]);

  async function load() {
    try {
      const items = await documentsApi.list();
      setDocuments(items);
      if (!selectedId && items[0]) selectDocument(items[0]);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudieron cargar documentos.", "error");
    }
  }

  function selectDocument(document: LocalDocument) {
    setSelectedId(document.id);
    setTitle(document.title);
    setFileName(document.fileName);
    setFileType(document.fileType);
    setContent(document.content);
    setNotes(document.notes ?? "");
  }

  function newDocument() {
    setSelectedId(null);
    setTitle("");
    setFileName("nota-local.txt");
    setFileType("text/plain");
    setContent("");
    setNotes("");
  }

  async function readFile(file: File) {
    const ext = extensionOf(file.name);
    if (!textExtensions.has(ext)) {
      toast.push("Solo se indexan archivos de texto. PDF y Word necesitan un extractor dedicado antes de guardarse.", "info");
      return;
    }
    try {
      const text = await file.text();
      setSelectedId(null);
      setTitle(file.name.replace(/\.[^.]+$/, ""));
      setFileName(file.name);
      setFileType(file.type || `text/${ext}`);
      setContent(text.slice(0, 250000));
      setNotes("");
    } catch {
      toast.push("No se pudo leer el archivo seleccionado.", "error");
    }
  }

  async function importNative() {
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: "Documentos", extensions: ["txt", "md", "markdown", "csv", "json", "pdf", "png", "jpg", "jpeg", "webp"] }]
      });
      if (typeof selected !== "string") return;
      const result = await documentsApi.importPath(selected);
      setSelectedId(null);
      setTitle(result.fileName.replace(/\.[^.]+$/, ""));
      setFileName(result.fileName);
      setFileType(result.fileType);
      setContent(result.content);
      setNotes(result.warning ?? "");
      if (result.warning) toast.push(result.warning, "info");
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo importar el documento.", "error");
    }
  }

  async function save() {
    try {
      const document = await documentsApi.save(selectedId, {
        title,
        fileName: fileName || `${title || "documento"}.txt`,
        fileType,
        content,
        notes: notes || null
      });
      setDocuments((current) => [document, ...current.filter((item) => item.id !== document.id)]);
      selectDocument(document);
      toast.push("Documento guardado e indexado.", "success");
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo guardar el documento.", "error");
    }
  }

  async function removeConfirmed() {
    if (!selectedId) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await documentsApi.remove(selectedId);
      setDocuments((current) => current.filter((item) => item.id !== selectedId));
      newDocument();
      setDeleteOpen(false);
      toast.push("Documento eliminado.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo eliminar el documento.";
      setDeleteError(message);
      toast.push(message, "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Biblioteca local"
        title="Documentos"
        description="Guarda textos, notas, codigo y archivos planos para que Appa los encuentre desde la busqueda universal."
        actions={
          <>
            <Button variant="secondary" onClick={newDocument}><Plus size={16} /> Nuevo</Button>
            <Button variant="secondary" onClick={importNative}><Upload size={16} /> Importar nativo</Button>
            <label className="focus-outline inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-white/10 bg-white/[0.055] px-3 text-sm font-semibold text-appa-soft transition hover:border-appa-gold/30 hover:bg-white/[0.08]">
              <Upload size={16} /> Importar texto
              <input className="hidden" type="file" onChange={(event) => event.target.files?.[0] ? readFile(event.target.files[0]) : undefined} />
            </label>
            <Button variant="primary" onClick={save}><Save size={16} /> Guardar</Button>
          </>
        }
      />

      <section className="grid grid-cols-[340px_1fr] gap-4 max-[980px]:grid-cols-1">
        <Card className="p-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-appa-soft">Biblioteca</h2>
            <Badge tone="muted">{documents.length}</Badge>
          </div>
          {documents.length ? (
            <div className="grid max-h-[640px] gap-2 overflow-auto pr-1">
              {documents.map((document) => (
                <button
                  key={document.id}
                  type="button"
                  onClick={() => selectDocument(document)}
                  className={`focus-outline rounded-md border p-3 text-left transition ${selected?.id === document.id ? "border-appa-gold/35 bg-appa-gold/10" : "border-white/10 bg-white/[0.035] hover:border-appa-gold/25"}`}
                >
                  <span className="block truncate text-sm font-semibold text-appa-soft">{document.title}</span>
                  <span className="mt-1 block truncate text-xs text-appa-muted">{document.fileName}</span>
                  <span className="mt-2 block text-xs text-appa-subtle">{new Date(document.updatedAt).toLocaleString("es-EC")}</span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState icon={<FileText size={22} />} title="Sin documentos" description="Crea una nota o importa un archivo de texto." />
          )}
        </Card>

        <Card className="p-4">
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
              <label>Titulo<Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Nombre del documento" /></label>
              <label>Archivo<Input value={fileName} onChange={(event) => setFileName(event.target.value)} placeholder="documento.txt" /></label>
            </div>
            <label>Tipo<Input value={fileType} onChange={(event) => setFileType(event.target.value)} placeholder="text/plain" /></label>
            <label>Notas<TextArea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} placeholder="Contexto, fuente o instrucciones personales" /></label>
            <label>Contenido<TextArea value={content} onChange={(event) => setContent(event.target.value)} rows={16} placeholder="Pega texto, apuntes o codigo" /></label>
            <div className="flex flex-wrap justify-between gap-2">
              <Badge tone="blue">{content.length.toLocaleString("es-EC")} caracteres</Badge>
              <div className="flex gap-2">
                {selectedId ? <Button variant="danger" onClick={() => { setDeleteError(""); setDeleteOpen(true); }}><Trash2 size={16} /> Eliminar</Button> : null}
                <Button variant="primary" onClick={save}><Save size={16} /> Guardar documento</Button>
              </div>
            </div>
          </div>
        </Card>
      </section>
      <ConfirmDialog
        open={deleteOpen}
        title="Eliminar documento"
        description={`Se eliminará “${(selected?.title ?? title) || "este documento"}” y dejará de aparecer en la búsqueda local.`}
        confirmLabel="Eliminar documento"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={removeConfirmed}
        onClose={() => { setDeleteOpen(false); setDeleteError(""); }}
      />
    </>
  );
}
