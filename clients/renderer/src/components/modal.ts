// Reusable confirmation/info dialog built from the shared .modal-* styles.
// Appended to document.body on construction and hidden by default; callers
// decide what each button does (the modal never auto-closes on button click).
export type ModalButtonVariant = "default" | "primary" | "discard";

export interface ModalButton {
  id?: string;
  label: string;
  variant?: ModalButtonVariant;
  onClick: () => void;
}

export interface ModalIds {
  overlay?: string;
  title?: string;
  body?: string;
  note?: string;
}

export interface ModalOpenOptions {
  title: string;
  body: string;
  note?: string;
  buttons: ModalButton[];
  // Backdrop click behaviour (Escape is wired by the owner too).
  onDismiss?: () => void;
}

export class Modal {
  readonly el: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly noteEl: HTMLElement;
  private readonly actionsEl: HTMLElement;
  private dismissHandler: (() => void) | null = null;

  constructor(ids: ModalIds = {}) {
    this.el = document.createElement("div");
    this.el.className = "modal-overlay";
    if (ids.overlay) this.el.id = ids.overlay;
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <h2></h2>
        <p class="modal-body"></p>
        <p class="modal-note"></p>
        <div class="modal-actions"></div>
      </div>
    `;

    const dialog = this.el.querySelector(".modal") as HTMLElement;
    if (ids.title) dialog.setAttribute("aria-labelledby", ids.title);

    this.titleEl = this.el.querySelector("h2") as HTMLElement;
    if (ids.title) this.titleEl.id = ids.title;
    this.bodyEl = this.el.querySelector(".modal-body") as HTMLElement;
    if (ids.body) this.bodyEl.id = ids.body;
    this.noteEl = this.el.querySelector(".modal-note") as HTMLElement;
    if (ids.note) this.noteEl.id = ids.note;
    this.actionsEl = this.el.querySelector(".modal-actions") as HTMLElement;

    this.el.addEventListener("click", (ev) => {
      if (ev.target !== this.el) return;
      if (this.dismissHandler) this.dismissHandler();
    });

    document.body.append(this.el);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(opts: ModalOpenOptions): void {
    this.titleEl.textContent = opts.title;
    this.bodyEl.textContent = opts.body;
    this.noteEl.textContent = opts.note ?? "";
    this.noteEl.hidden = !opts.note;
    this.actionsEl.innerHTML = "";
    for (const b of opts.buttons) {
      const btn = document.createElement("button");
      btn.type = "button";
      if (b.id) btn.id = b.id;
      btn.textContent = b.label;
      if (b.variant === "primary") btn.className = "primary";
      else if (b.variant === "discard") btn.className = "discard";
      btn.addEventListener("click", b.onClick);
      this.actionsEl.append(btn);
    }
    this.dismissHandler = opts.onDismiss ?? null;
    this.el.hidden = false;
    (this.actionsEl.querySelector("button") as HTMLButtonElement | null)?.focus();
  }

  setNote(text: string): void {
    this.noteEl.textContent = text;
    this.noteEl.hidden = false;
  }

  close(): void {
    this.el.hidden = true;
    this.dismissHandler = null;
  }
}
