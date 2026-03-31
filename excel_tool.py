import tkinter as tk
from tkinter import filedialog, messagebox, ttk
import pandas as pd
import re
import os

# ── Constants ──────────────────────────────────────────────────────────────────

HOVER_BG    = "#dce8f5"
TITLE_COLOR = "#1a6bbf"
CARD_BG     = "#ffffff"
BG_COLOR    = "#f5f8ff"

# Characters not allowed in filenames on Windows
_INVALID_CHARS = re.compile(r'[\\/:*?"<>|]')


# ── Core Logic ─────────────────────────────────────────────────────────────────

def split_excel(file_path, output_dir):
    df = pd.read_excel(file_path)
    first_column = df.columns[0]
    unique_values = df[first_column].unique()
    os.makedirs(output_dir, exist_ok=True)
    for value in unique_values:
        filtered_df = df[df[first_column] == value]
        safe_value = _INVALID_CHARS.sub("-", str(value))
        filtered_df.to_excel(os.path.join(output_dir, f"{safe_value}.xlsx"), index=False)
    return len(unique_values)


def merge_excels(file_paths, output_path):
    # Validate that all files have identical columns
    all_columns = []
    for fp in file_paths:
        cols = pd.read_excel(fp, nrows=0).columns.tolist()
        all_columns.append((os.path.basename(fp), cols))

    reference_name, reference_cols = all_columns[0]
    mismatches = [
        name for name, cols in all_columns[1:]
        if cols != reference_cols
    ]
    if mismatches:
        raise ValueError(
            f"אי-התאמה בעמודות!\n"
            f"קובץ ייחוס: {reference_name}\n"
            f"קבצים עם עמודות שונות:\n" + "\n".join(f"  - {m}" for m in mismatches)
        )

    # Read and concatenate in chunks to handle large numbers of files
    dfs = []
    for fp in file_paths:
        dfs.append(pd.read_excel(fp))
    merged = pd.concat(dfs, ignore_index=True)
    dfs.clear()  # free memory before writing
    merged.to_excel(output_path, index=False)
    return len(merged)


# ── UI ─────────────────────────────────────────────────────────────────────────

def run_split():
    file_path = filedialog.askopenfilename(
        title="בחרי קובץ אקסל לפיצול",
        filetypes=[("קבצי אקסל", "*.xlsx *.xls")]
    )
    if not file_path:
        return

    output_dir = filedialog.askdirectory(title="בחרי תיקייה לשמירת הקבצים")
    if not output_dir:
        return

    try:
        count = split_excel(file_path, output_dir)
        messagebox.showinfo("סיום!", f"הקובץ פוצל ל-{count} קבצים.\nנשמרו בתיקייה:\n{output_dir}")
    except Exception as e:
        messagebox.showerror("שגיאה", str(e))


def run_merge():
    file_paths = filedialog.askopenfilenames(
        title="בחרי קבצי אקסל לאיחוד",
        filetypes=[("קבצי אקסל", "*.xlsx *.xls")]
    )
    if not file_paths:
        return

    output_path = filedialog.asksaveasfilename(
        title="שמרי את הקובץ המאוחד בשם",
        defaultextension=".xlsx",
        filetypes=[("קובץ אקסל", "*.xlsx")]
    )
    if not output_path:
        return

    try:
        total_rows = merge_excels(file_paths, output_path)
        messagebox.showinfo("סיום!", f"אוחדו {len(file_paths)} קבצים — {total_rows} שורות סה\"כ.\nנשמר ב:\n{output_path}")
    except ValueError as e:
        messagebox.showwarning("אי-התאמה בעמודות", str(e))
    except Exception as e:
        messagebox.showerror("שגיאה", str(e))



def make_card(parent, title, description, command):
    """A clickable card that works on both Mac and Windows."""
    card = tk.Frame(parent, bd=2, relief="groove", padx=20, pady=20,
                    cursor="hand2", bg=CARD_BG)
    tk.Label(card, text=title, font=("Helvetica", 16, "bold"),
             fg=TITLE_COLOR, justify="center", bg=CARD_BG).pack()
    tk.Label(card, text=description, font=("Helvetica", 12), fg="#444444",
             wraplength=150, justify="center", bg=CARD_BG).pack(pady=(8, 0))

    def on_enter(e):
        card.config(bg=HOVER_BG)
        for w in card.winfo_children():
            w.config(bg=HOVER_BG)

    def on_leave(e):
        card.config(bg=CARD_BG)
        for w in card.winfo_children():
            w.config(bg=CARD_BG)

    for widget in [card] + card.winfo_children():
        widget.bind("<Button-1>", lambda e: command())
        widget.bind("<Enter>", on_enter)
        widget.bind("<Leave>", on_leave)

    return card


def build_ui():
    root = tk.Tk()
    root.title("Nofar Magic Tool")
    root.geometry("500x300")
    root.resizable(False, False)
    root.config(bg=BG_COLOR)

    # Title
    tk.Label(root, text="Nofar Magic Tool", font=("Helvetica", 20, "bold"),
             fg=TITLE_COLOR, pady=16, bg=BG_COLOR).pack()

    # Separator
    ttk.Separator(root, orient="horizontal").pack(fill="x", padx=20)

    # Subtitle — RTL
    tk.Label(root, text="מה תרצי לעשות?", font=("Helvetica", 13, "bold"), pady=12,
             justify="right", bg=BG_COLOR, fg="#1a1a2e").pack(anchor="e", padx=30)

    # Cards row
    cards_frame = tk.Frame(root, bg=BG_COLOR)
    cards_frame.pack(padx=20, pady=4)

    split_card = make_card(
        cards_frame,
        title="✂ פיצול",
        description="פצלי קובץ אקסל אחד\nלפי העמודה הראשונה",
        command=run_split
    )
    split_card.grid(row=0, column=0, padx=12)

    merge_card = make_card(
        cards_frame,
        title="⊕ איחוד",
        description="אחדי מספר קבצי אקסל\nלקובץ אחד",
        command=run_merge
    )
    merge_card.grid(row=0, column=1, padx=12)

    # Exit button (Label styled as button — works on Mac and Windows)
    exit_btn = tk.Label(root, text="יציאה", font=("Helvetica", 12, "bold"),
                        fg="white", bg="#e05555", padx=20, pady=8, cursor="hand2")
    exit_btn.pack(pady=(12, 0))
    exit_btn.bind("<Button-1>", lambda e: root.quit())
    exit_btn.bind("<Enter>", lambda e: exit_btn.config(bg="#c04444"))
    exit_btn.bind("<Leave>", lambda e: exit_btn.config(bg="#e05555"))

    root.mainloop()


if __name__ == "__main__":
    build_ui()
