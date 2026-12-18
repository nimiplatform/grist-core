export type ColumnType =
  | 'Text'
  | 'Numeric'
  | 'Currency'
  | 'Date'
  | 'Choice'
  | 'Toggle'
  | 'Reference'
  | 'Formula';

export type FormulaDisplayFormat = 'auto' | 'number' | 'currency' | 'percent' | 'text';

export type CellScalar = string | number | boolean | null;

export interface ColumnDef {
  readonly id: string;
  readonly name: string;
  readonly type: ColumnType;
  readonly width?: number;
  /** Formula string starting with '=' when type === 'Formula'. */
  readonly formula?: string;
  /** Optional display format hint for Formula columns. */
  readonly format?: FormulaDisplayFormat;
  /** Allowed option labels when type === 'Choice'. */
  readonly choices?: readonly string[];
  /** Target table ID when type === 'Reference'. */
  readonly refTableId?: string;
  /** Target display column name/id when type === 'Reference'. */
  readonly refDisplayCol?: string;
}

export interface RowRecord {
  readonly id: string;
  readonly cells: Readonly<Record<string, CellScalar>>;
}

export interface GristTable {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly columns: readonly ColumnDef[];
  readonly rows: readonly RowRecord[];
}

export interface Workbook {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
  readonly tables: readonly GristTable[];
}

export type FormulaErrorCode = '#CYCLE!' | '#DIV/0!' | '#ERR';

export interface EvaluatedCell {
  readonly value: CellScalar;
  readonly error?: FormulaErrorCode;
  readonly errorDetail?: string;
}

export interface ColumnSummaryStats {
  readonly count: number;
  readonly nonEmptyCount: number;
  readonly numericCount: number;
  readonly sum: number | null;
  readonly avg: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

export interface EvaluatedTable {
  readonly tableId: string;
  readonly rowsById: ReadonlyMap<string, Readonly<Record<string, EvaluatedCell>>>;
  readonly columnStats: Readonly<Record<string, ColumnSummaryStats>>;
}

export interface EvaluatedWorkbook {
  readonly tablesById: ReadonlyMap<string, EvaluatedTable>;
}

export type ViewMode = 'grid' | 'master-detail' | 'kanban' | 'charts';

export interface SortConfig {
  readonly columnId: string;
  readonly direction: 'asc' | 'desc';
}
