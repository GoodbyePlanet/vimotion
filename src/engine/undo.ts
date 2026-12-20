export interface Snapshot {
  text: string;
  cursor: number;
}

/** Snapshot-based undo history. Each entry is the state before one change. */
export class UndoStack {
  private undoList: Snapshot[] = [];
  private redoList: Snapshot[] = [];

  constructor(private readonly limit = 500) {}

  /** Record the state before a change. Clears redo history. */
  push(before: Snapshot): void {
    if (this.undoList.at(-1)?.text === before.text) {
      return;
    }

    this.undoList.push(before);

    if (this.undoList.length > this.limit) {
      this.undoList.shift();
    }

    this.redoList = [];
  }

  undo(current: Snapshot): Snapshot | null {
    const prev = this.undoList.pop();

    if (!prev) {
      return null;
    }

    this.redoList.push(current);

    return prev;
  }

  redo(current: Snapshot): Snapshot | null {
    const next = this.redoList.pop();

    if (!next) {
      return null;
    }

    this.undoList.push(current);

    return next;
  }
}
