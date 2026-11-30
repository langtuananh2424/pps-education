import { Plugin, UpcastWriter } from "ckeditor5";
import type { ViewDocumentFragment, ViewElement, ViewNode } from "ckeditor5";
import { alertDialog } from "./dialogs";

/**
 * Bổ sung ngoài SDD gốc, đã xác nhận với người dùng 2026-11-17 — "nhập nhanh Excel vào CKE": GV copy
 * 1 vùng ô từ Excel (kèm header, đúng tên cột file Excel import đang dùng — xem
 * QuestionImportFieldAliases.java, bản TS song song ở ALIASES dưới, KHÔNG import chéo code Java) rồi
 * dán (Ctrl+V) thẳng vào khung CKE — mỗi dòng dữ liệu tự sinh ra đúng widget tương ứng với mã ở cột
 * "Loại câu hỏi", KHÔNG cần tạo riêng qua Excel import (.xlsx) + Kho câu hỏi nữa.
 *
 * Cơ chế: hook vào `ClipboardPipeline#inputTransformation` Ở TẦNG VIEW (mirror ĐÚNG cách
 * BlankWidgetPlugin tự nhận diện "___" lúc dán) — khi trình duyệt dán dữ liệu copy từ Excel, clipboard
 * luôn kèm theo 1 bảng `<table>` HTML thật. Nếu bảng đó có header khớp tên cột đã biết, thay thế
 * TOÀN BỘ bảng bằng ĐÚNG hình dạng view (div/span/label kèm class/data-*) mà các widget khác
 * (ChoiceWidgetPlugin/BlankWidgetPlugin/ChunkWidgetPlugin/AudioWidgetPlugin) đã tự đăng ký upcast sẵn
 * — KHÔNG viết lại logic tạo widget, chỉ "giả vờ" như GV tự gõ ra đúng HTML đó, để pipeline upcast có
 * sẵn tự chuyển thành widget thật đúng như khi gõ tay.
 *
 * V1 — chỉ hỗ trợ các mã PHẲNG (1 dòng = 1 câu/widget độc lập), KHÔNG tự chèn đường kẻ ngang "—" giữa
 * các dòng (mỗi dòng vẫn nằm chung 1 khối văn bản liền mạch — muốn tách thành câu riêng thì GV tự
 * thêm "—" sau khi dán, xem Javadoc QuestionBankService#buildCkeditorMultipartRequests). Mã không
 * khớp 1 trong các mã dưới đây → giữ nguyên dòng đó dưới dạng CHỮ THƯỜNG (không mất dữ liệu), báo lỗi
 * rõ qua alertDialog liệt kê đúng số dòng.
 */

/** Mirror ĐÚNG thuật toán QuestionImportFieldAliases.normalize() (Java) — trim, lowercase, coi "/"-"_" như khoảng trắng, bỏ dấu tiếng Việt. */
function normalizeHeader(text: string): string {
  const lowered = text.trim().toLowerCase().replace(/[\s/\-_]+/g, " ").trim();
  const decomposed = lowered.normalize("NFD").replace(/\p{M}/gu, "");
  return decomposed.replace(/đ/g, "d");
}

const COLUMN_ALIASES: Record<string, string> = {
  "loai cau hoi": "kind", "loai": "kind", "question type": "kind", "type": "kind",
  "noi dung": "content", "content": "content", "question": "content",
  "dap an a": "choiceA", "answer a": "choiceA", "option a": "choiceA",
  "dap an b": "choiceB", "answer b": "choiceB", "option b": "choiceB",
  "dap an c": "choiceC", "answer c": "choiceC", "option c": "choiceC",
  "dap an d": "choiceD", "answer d": "choiceD", "option d": "choiceD",
  "dap an dung": "correctAnswer", "correct answer": "correctAnswer",
  "url audio": "audioUrl", "audio url": "audioUrl",
  "url hinh anh": "imageUrl", "image url": "imageUrl"
};

const SUPPORTED_KINDS = new Set([
  "TRAC_NGHIEM", "TRAC_NGHIEM_VOICE", "NGHE_NHIEU_DAP_AN", "NGHE_CHON_HINH",
  "DIEN_TU_HOP_TU_VUNG", "DIEN_TU_HOP_TU_VUNG_ANH", "DIEN_TU_DOAN_VAN",
  "SAP_XEP_CAU", "SAP_XEP_CHU_CAI", "TU_LUAN"
]);

interface ParsedRow {
  kind: string;
  content: string;
  choices: string[]; // A, B, C, D theo thứ tự — rỗng nếu trống
  correctAnswer: string;
  audioUrl: string;
  imageUrl: string;
}

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter}`;
}

function viewText(node: ViewNode | ViewElement): string {
  if ((node as any).is?.("$text") || (node as any).is?.("$textProxy")) return (node as any).data as string;
  if ((node as ViewElement).is?.("element")) {
    return Array.from((node as ViewElement).getChildren()).map(viewText).join("");
  }
  return "";
}

export default class ExcelPasteWidgetPlugin extends Plugin {
  init() {
    const editor = this.editor;
    const clipboardPipeline = editor.plugins.get("ClipboardPipeline") as any;
    const upcastWriter = new UpcastWriter(editor.editing.view.document);

    clipboardPipeline.on("inputTransformation", (_evt: unknown, data: { content: ViewDocumentFragment }) => {
      this._tryReplaceExcelTable(upcastWriter, data.content);
    });
  }

  private _findTable(parent: ViewElement | ViewDocumentFragment): ViewElement | null {
    for (const child of Array.from(parent.getChildren())) {
      if ((child as ViewElement).is?.("element", "table")) return child as ViewElement;
      if ((child as ViewElement).is?.("element")) {
        const found = this._findTable(child as ViewElement);
        if (found) return found;
      }
    }
    return null;
  }

  private _collectRows(table: ViewElement): ViewElement[][] {
    const rows: ViewElement[][] = [];
    const walk = (el: ViewElement) => {
      for (const child of Array.from(el.getChildren())) {
        const c = child as ViewElement;
        if (!c.is?.("element")) continue;
        if (c.name === "tr") {
          rows.push(Array.from(c.getChildren()).filter((x) => (x as ViewElement).is?.("element")) as ViewElement[]);
        } else {
          walk(c);
        }
      }
    };
    walk(table);
    return rows;
  }

  private _tryReplaceExcelTable(writer: UpcastWriter, content: ViewDocumentFragment) {
    const table = this._findTable(content);
    if (!table) return;
    const rows = this._collectRows(table);
    if (rows.length < 2) return;

    const headerCells = rows[0].map((c) => normalizeHeader(viewText(c)));
    const columnOf: Record<string, number> = {};
    headerCells.forEach((h, i) => {
      const field = COLUMN_ALIASES[h];
      if (field) columnOf[field] = i;
    });
    // Bắt buộc có "kind" + "content" mới coi là bảng Excel đề bài hợp lệ — tránh nhận nhầm 1 bảng
    // dữ liệu bất kỳ khác (VD GV dán 1 bảng thật trong đề bài) thành bảng import.
    if (columnOf.kind === undefined || columnOf.content === undefined) return;

    const cellText = (row: ViewElement[], field: string): string => {
      const idx = columnOf[field];
      return idx !== undefined && row[idx] ? viewText(row[idx]).trim() : "";
    };

    const parsed: ParsedRow[] = rows.slice(1).map((row) => ({
      kind: cellText(row, "kind").toUpperCase(),
      content: cellText(row, "content"),
      choices: ["choiceA", "choiceB", "choiceC", "choiceD"].map((f) => cellText(row, f)),
      correctAnswer: cellText(row, "correctAnswer"),
      audioUrl: cellText(row, "audioUrl"),
      imageUrl: cellText(row, "imageUrl")
    }));

    const replacement: ViewNode[] = [];
    const unsupportedLines: number[] = [];

    parsed.forEach((row, i) => {
      if (!row.kind) return; // dòng trống bỏ qua
      if (!SUPPORTED_KINDS.has(row.kind)) {
        unsupportedLines.push(i + 2); // +2: bỏ header (dòng 1) + 1-based
        const p = writer.createElement("p");
        writer.insertChild(0, writer.createText(`[${row.kind}] ${row.content}`), p);
        replacement.push(p);
        return;
      }
      this._buildRowElements(writer, row).forEach((el) => replacement.push(el));
    });

    // Xoá bảng gốc, chèn thẳng các phần tử vừa dựng vào ĐÚNG vị trí bảng đó trong fragment dán.
    const index = table.index;
    if (index === null) return;
    const tableParent = table.parent;
    if (!tableParent) return;
    writer.remove(table);
    writer.insertChild(index, replacement, tableParent as any);

    if (unsupportedLines.length > 0) {
      void alertDialog(
        `${unsupportedLines.length} dòng có mã "Loại câu hỏi" chưa hỗ trợ dán nhanh (dòng ${unsupportedLines.join(", ")}) — đã giữ lại dưới dạng chữ thường, cần soạn tay cho các dòng đó.`
      );
    }
  }

  private _buildRowElements(writer: UpcastWriter, row: ParsedRow): ViewNode[] {
    const elements: ViewNode[] = [];
    const audioEl = row.audioUrl ? writer.createElement("audio", { src: row.audioUrl }) : null;

    const isChoiceKind = row.kind === "TRAC_NGHIEM" || row.kind === "TRAC_NGHIEM_VOICE" || row.kind === "NGHE_NHIEU_DAP_AN" || row.kind === "NGHE_CHON_HINH";
    const isWordBankKind = row.kind === "DIEN_TU_HOP_TU_VUNG" || row.kind === "DIEN_TU_HOP_TU_VUNG_ANH" || row.kind === "DIEN_TU_DOAN_VAN";
    const isChunkKind = row.kind === "SAP_XEP_CAU" || row.kind === "SAP_XEP_CHU_CAI";

    if (audioEl) elements.push(audioEl);

    if (isChoiceKind) {
      const stem = writer.createElement("p");
      writer.insertChild(0, writer.createText(row.content), stem);
      elements.push(stem);

      const correctLetters = new Set(row.correctAnswer.split("|").map((s) => s.trim().toUpperCase()).filter(Boolean));
      const group = writer.createElement("div", { class: "q-choice-group" });
      const imageUrls = row.kind === "NGHE_CHON_HINH" ? row.imageUrl.split("|").map((s) => s.trim()) : [];
      row.choices.forEach((text, i) => {
        if (!text) return;
        const letter = String.fromCharCode(65 + i);
        const label = writer.createElement("label", {
          class: "q-choice-option",
          "data-option-id": nextId("o"),
          "data-correct": correctLetters.has(letter) ? "true" : "false"
        });
        writer.insertChild(0, writer.createText(text), label);
        if (imageUrls[i]) writer.insertChild(1, writer.createElement("img", { src: imageUrls[i] }), label);
        writer.insertChild(i, label, group as any);
      });
      elements.push(group);
    } else if (isWordBankKind) {
      const parts = row.content.split(/_{3,}/);
      const answers = row.correctAnswer.split("|").map((s) => s.trim());
      const p = writer.createElement("p");
      let cursor = 0;
      parts.forEach((part, i) => {
        if (part) {
          writer.insertChild(cursor, writer.createText(part), p);
          cursor++;
        }
        if (i < parts.length - 1) {
          const blank = writer.createElement("span", {
            class: "q-blank",
            "data-blank-id": nextId("b"),
            "data-answer": answers[i] ?? ""
          });
          writer.insertChild(cursor, blank, p);
          cursor++;
        }
      });
      elements.push(p);
    } else if (isChunkKind) {
      const chunks = row.correctAnswer.split("|").map((s) => s.trim()).filter(Boolean);
      const p = writer.createElement("p");
      chunks.forEach((text, i) => {
        const chunk = writer.createElement("span", { class: "q-chunk", "data-chunk-id": nextId("c") });
        writer.insertChild(0, writer.createText(text), chunk);
        writer.insertChild(i * 2, chunk, p);
        if (i < chunks.length - 1) writer.insertChild(i * 2 + 1, writer.createText(" "), p);
      });
      elements.push(p);
    } else {
      // TU_LUAN — chỉ cần đề bài, không widget.
      const p = writer.createElement("p");
      writer.insertChild(0, writer.createText(row.content), p);
      elements.push(p);
    }

    return elements;
  }
}
