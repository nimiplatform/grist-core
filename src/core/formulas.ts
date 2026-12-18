import type {
  CellScalar,
  ColumnDef,
  ColumnSummaryStats,
  EvaluatedCell,
  EvaluatedTable,
  EvaluatedWorkbook,
  FormulaErrorCode,
  GristTable,
  RowRecord,
  Workbook,
} from './types';

// ---------------------------------------------------------------------------
// Error classes
// ---------------------------------------------------------------------------

class FormulaEvalError extends Error {
  readonly code: FormulaErrorCode;
  constructor(code: FormulaErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type TokenKind =
  | 'number'
  | 'string'
  | 'field'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'dot'
  | 'eof';

interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly pos: number;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i];

    // Whitespace
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // String literals ("..." or '...')
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i += 1;
      let buf = '';
      let closed = false;
      while (i < n) {
        if (source[i] === '\\' && i + 1 < n) {
          const next = source[i + 1];
          if (next === 'n') buf += '\n';
          else if (next === 't') buf += '\t';
          else buf += next;
          i += 2;
        } else if (source[i] === quote) {
          closed = true;
          i += 1;
          break;
        } else {
          buf += source[i];
          i += 1;
        }
      }
      if (!closed) {
        throw new FormulaEvalError('#ERR', `Unterminated string at position ${start}`);
      }
      tokens.push({ kind: 'string', value: buf, pos: start });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < n && /[0-9]/.test(source[i + 1]))) {
      const start = i;
      let hasDot = ch === '.';
      i += 1;
      while (i < n) {
        const c = source[i];
        if (/[0-9]/.test(c)) {
          i += 1;
        } else if (c === '.' && !hasDot) {
          hasDot = true;
          i += 1;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'number', value: source.slice(start, i), pos: start });
      continue;
    }

    // Field references: $ColName or $[Column Name]
    if (ch === '$') {
      const start = i;
      i += 1;
      if (i < n && source[i] === '[') {
        i += 1;
        let buf = '';
        let closed = false;
        while (i < n) {
          if (source[i] === ']') {
            closed = true;
            i += 1;
            break;
          }
          buf += source[i];
          i += 1;
        }
        if (!closed || !buf.trim()) {
          throw new FormulaEvalError('#ERR', `Invalid bracketed field reference at position ${start}`);
        }
        tokens.push({ kind: 'field', value: buf.trim(), pos: start });
        continue;
      }
      const nameStart = i;
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) {
        i += 1;
      }
      const name = source.slice(nameStart, i);
      if (!name) {
        throw new FormulaEvalError('#ERR', `Expected column name after '$' at position ${start}`);
      }
      tokens.push({ kind: 'field', value: name, pos: start });
      continue;
    }

    // Identifiers (functions, TRUE/FALSE, bare column or table names)
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) {
        i += 1;
      }
      tokens.push({ kind: 'ident', value: source.slice(start, i), pos: start });
      continue;
    }

    // Two-character operators
    const two = source.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<>' || two === '<=' || two === '>=') {
      tokens.push({ kind: 'op', value: two, pos: i });
      i += 2;
      continue;
    }

    // Single-character punctuation & operators
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === '.') {
      tokens.push({ kind: 'dot', value: ch, pos: i });
      i += 1;
      continue;
    }
    if ('+-*/%^=<>!&'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch, pos: i });
      i += 1;
      continue;
    }

    throw new FormulaEvalError('#ERR', `Unexpected character '${ch}' at position ${i}`);
  }

  tokens.push({ kind: 'eof', value: '', pos: n });
  return tokens;
}

// ---------------------------------------------------------------------------
// AST
// ---------------------------------------------------------------------------

type Expr =
  | { readonly type: 'literal'; readonly value: CellScalar }
  | { readonly type: 'field'; readonly name: string }
  | { readonly type: 'ident'; readonly name: string }
  | { readonly type: 'member'; readonly tableName: string; readonly colName: string }
  | { readonly type: 'unary'; readonly op: string; readonly arg: Expr }
  | { readonly type: 'binary'; readonly op: string; readonly left: Expr; readonly right: Expr }
  | { readonly type: 'call'; readonly name: string; readonly args: readonly Expr[] };

class Parser {
  private index = 0;
  private readonly tokens: readonly Token[];

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.index];
  }

  private advance(): Token {
    const tok = this.tokens[this.index];
    if (tok.kind !== 'eof') {
      this.index += 1;
    }
    return tok;
  }

  parse(): Expr {
    const expr = this.parseComparison();
    if (this.peek().kind !== 'eof') {
      throw new FormulaEvalError('#ERR', `Unexpected token '${this.peek().value}'`);
    }
    return expr;
  }

  private parseComparison(): Expr {
    let left = this.parseConcat();
    while (
      this.peek().kind === 'op' &&
      ['=', '==', '!=', '<>', '<', '<=', '>', '>='].includes(this.peek().value)
    ) {
      const op = this.advance().value;
      const right = this.parseConcat();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseConcat(): Expr {
    let left = this.parseAdditive();
    while (this.peek().kind === 'op' && this.peek().value === '&') {
      const op = this.advance().value;
      const right = this.parseAdditive();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '+' || this.peek().value === '-')
    ) {
      const op = this.advance().value;
      const right = this.parseMultiplicative();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parsePower();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.advance().value;
      const right = this.parsePower();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parsePower(): Expr {
    let left = this.parseUnary();
    while (this.peek().kind === 'op' && this.peek().value === '^') {
      const op = this.advance().value;
      const right = this.parseUnary();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (
      this.peek().kind === 'op' &&
      (this.peek().value === '-' || this.peek().value === '+' || this.peek().value === '!')
    ) {
      const op = this.advance().value;
      return { type: 'unary', op, arg: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const tok = this.peek();

    if (tok.kind === 'number') {
      this.advance();
      const num = Number(tok.value);
      if (!Number.isFinite(num)) {
        throw new FormulaEvalError('#ERR', `Invalid number '${tok.value}'`);
      }
      return { type: 'literal', value: num };
    }

    if (tok.kind === 'string') {
      this.advance();
      return { type: 'literal', value: tok.value };
    }

    if (tok.kind === 'field') {
      this.advance();
      return { type: 'field', name: tok.value };
    }

    if (tok.kind === 'ident') {
      this.advance();
      const upper = tok.value.toUpperCase();

      // Function call: NAME(arg1, arg2, ...)
      if (this.peek().kind === 'lparen') {
        this.advance();
        const args: Expr[] = [];
        if (this.peek().kind !== 'rparen') {
          args.push(this.parseComparison());
          while (this.peek().kind === 'comma') {
            this.advance();
            args.push(this.parseComparison());
          }
        }
        if (this.peek().kind !== 'rparen') {
          throw new FormulaEvalError('#ERR', `Missing closing ')' for ${tok.value}()`);
        }
        this.advance();
        return { type: 'call', name: upper, args };
      }

      // Cross-table column reference: TableName.ColName
      if (this.peek().kind === 'dot') {
        this.advance();
        const next = this.peek();
        if (next.kind !== 'ident') {
          throw new FormulaEvalError('#ERR', `Expected column name after '${tok.value}.'`);
        }
        this.advance();
        return { type: 'member', tableName: tok.value, colName: next.value };
      }

      if (upper === 'TRUE') return { type: 'literal', value: true };
      if (upper === 'FALSE') return { type: 'literal', value: false };
      if (upper === 'NULL' || upper === 'NONE') return { type: 'literal', value: null };

      return { type: 'ident', name: tok.value };
    }

    if (tok.kind === 'lparen') {
      this.advance();
      const inner = this.parseComparison();
      if (this.peek().kind !== 'rparen') {
        throw new FormulaEvalError('#ERR', `Missing closing ')'`);
      }
      this.advance();
      return inner;
    }

    throw new FormulaEvalError(
      '#ERR',
      tok.kind === 'eof' ? 'Unexpected end of formula' : `Unexpected token '${tok.value}'`,
    );
  }
}

export function parseFormulaAst(rawFormula: string): Expr {
  const trimmed = rawFormula.trim();
  const body = trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed;
  if (!body) {
    throw new FormulaEvalError('#ERR', 'Empty formula');
  }
  const tokens = tokenize(body);
  return new Parser(tokens).parse();
}

// ---------------------------------------------------------------------------
// Value coercion helpers
// ---------------------------------------------------------------------------

function toNumber(value: CellScalar, context: string): number {
  if (value === null || value === '') return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new FormulaEvalError('#ERR', `Non-finite number in ${context}`);
    return value;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  const cleaned = String(value).replace(/[$,%\s,]/g, '');
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) {
    throw new FormulaEvalError('#ERR', `Cannot convert '${value}' to number in ${context}`);
  }
  return parsed;
}

function toNumericOrNull(value: CellScalar): number | null {
  if (value === null || value === '' || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[$,%\s,]/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function toBoolean(value: CellScalar): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    return trimmed !== '' && trimmed !== 'false' && trimmed !== '0';
  }
  return false;
}

function scalarEquals(a: CellScalar, b: CellScalar): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  const strA = String(a).trim();
  const strB = String(b).trim();
  if (strA === strB) return true;
  const numA = Number(strA);
  const numB = Number(strB);
  if (strA !== '' && strB !== '' && Number.isFinite(numA) && Number.isFinite(numB)) {
    return numA === numB;
  }
  return strA.toLowerCase() === strB.toLowerCase();
}

function compareScalars(a: CellScalar, b: CellScalar): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  const numA = toNumericOrNull(a);
  const numB = toNumericOrNull(b);
  if (numA !== null && numB !== null) {
    return numA < numB ? -1 : numA > numB ? 1 : 0;
  }
  return String(a).localeCompare(String(b));
}

// ---------------------------------------------------------------------------
// Table / Column Resolution
// ---------------------------------------------------------------------------

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '_');
}

function findTable(workbook: Workbook, nameOrId: string): GristTable | undefined {
  const direct = workbook.tables.find((t) => t.id === nameOrId || t.name === nameOrId);
  if (direct) return direct;
  const norm = normalizeKey(nameOrId);
  return workbook.tables.find(
    (t) => normalizeKey(t.id) === norm || normalizeKey(t.name) === norm,
  );
}

function findColumn(table: GristTable, nameOrId: string): ColumnDef | undefined {
  const direct = table.columns.find((c) => c.id === nameOrId || c.name === nameOrId);
  if (direct) return direct;
  const norm = normalizeKey(nameOrId);
  return table.columns.find(
    (c) => normalizeKey(c.id) === norm || normalizeKey(c.name) === norm,
  );
}

// ---------------------------------------------------------------------------
// Reactive Workbook Evaluator with Cycle Detection
// ---------------------------------------------------------------------------

export function evaluateWorkbook(workbook: Workbook): EvaluatedWorkbook {
  const astCache = new Map<string, Expr | FormulaEvalError>();
  const cellCache = new Map<string, EvaluatedCell>();
  const visiting = new Set<string>();
  const aggVisiting = new Set<string>();

  function getAst(formula: string): Expr {
    const key = formula.trim();
    const cached = astCache.get(key);
    if (cached) {
      if (cached instanceof FormulaEvalError) throw cached;
      return cached;
    }
    try {
      const ast = parseFormulaAst(key);
      astCache.set(key, ast);
      return ast;
    } catch (err) {
      const evalErr =
        err instanceof FormulaEvalError
          ? err
          : new FormulaEvalError('#ERR', err instanceof Error ? err.message : String(err));
      astCache.set(key, evalErr);
      throw evalErr;
    }
  }

  function resolveRowField(table: GristTable, row: RowRecord, fieldName: string): CellScalar {
    if (fieldName === 'id' || fieldName.toLowerCase() === 'id') {
      return row.id;
    }
    const col = findColumn(table, fieldName);
    if (!col) {
      throw new FormulaEvalError(
        '#ERR',
        `Unknown column '${fieldName}' in table '${table.name}'`,
      );
    }
    const evaluated = evalCell(table, row, col);
    if (evaluated.error) {
      throw new FormulaEvalError(evaluated.error, evaluated.errorDetail ?? evaluated.error);
    }
    return evaluated.value;
  }

  function resolveColumnValues(
    targetTable: GristTable,
    colRefName: string,
  ): CellScalar[] {
    const col = findColumn(targetTable, colRefName);
    if (!col) {
      throw new FormulaEvalError(
        '#ERR',
        `Unknown column '${colRefName}' in table '${targetTable.name}'`,
      );
    }
    const aggKey = `agg:${targetTable.id}:${col.id}`;
    if (aggVisiting.has(aggKey)) {
      throw new FormulaEvalError(
        '#CYCLE!',
        `Circular aggregate reference on ${targetTable.name}.${col.name}`,
      );
    }
    aggVisiting.add(aggKey);
    try {
      const values: CellScalar[] = [];
      for (const r of targetTable.rows) {
        const res = evalCell(targetTable, r, col);
        if (res.error) {
          throw new FormulaEvalError(res.error, res.errorDetail ?? res.error);
        }
        values.push(res.value);
      }
      return values;
    } finally {
      aggVisiting.delete(aggKey);
    }
  }

  function extractColumnTarget(
    arg: Expr,
    currentTable: GristTable,
  ): { table: GristTable; colName: string } | null {
    if (arg.type === 'field' || arg.type === 'ident') {
      return { table: currentTable, colName: arg.name };
    }
    if (arg.type === 'member') {
      const tbl = findTable(workbook, arg.tableName);
      if (!tbl) {
        throw new FormulaEvalError('#ERR', `Unknown table '${arg.tableName}'`);
      }
      return { table: tbl, colName: arg.colName };
    }
    if (arg.type === 'literal' && typeof arg.value === 'string') {
      if (arg.value.includes('.')) {
        const [tblName, colName] = arg.value.split('.', 2);
        const tbl = findTable(workbook, tblName);
        if (!tbl) throw new FormulaEvalError('#ERR', `Unknown table '${tblName}'`);
        return { table: tbl, colName };
      }
      return { table: currentTable, colName: arg.value };
    }
    return null;
  }

  function resolveNameArg(
    arg: Expr,
    table: GristTable,
    row: RowRecord,
    kind: 'table' | 'column',
  ): string {
    if (arg.type === 'ident') return arg.name;
    if (arg.type === 'field') return arg.name;
    if (arg.type === 'literal' && typeof arg.value === 'string') return arg.value;
    const evaluated = evalExpr(arg, table, row);
    if (typeof evaluated === 'string' && evaluated.trim()) return evaluated.trim();
    throw new FormulaEvalError('#ERR', `Expected ${kind} name`);
  }

  function evalExpr(expr: Expr, table: GristTable, row: RowRecord): CellScalar {
    switch (expr.type) {
      case 'literal':
        return expr.value;

      case 'field':
        return resolveRowField(table, row, expr.name);

      case 'ident':
        return resolveRowField(table, row, expr.name);

      case 'member': {
        const tbl = findTable(workbook, expr.tableName);
        if (!tbl) {
          throw new FormulaEvalError('#ERR', `Unknown table '${expr.tableName}'`);
        }
        throw new FormulaEvalError(
          '#ERR',
          `Table column '${tbl.name}.${expr.colName}' must be used inside an aggregate function like SUM() or LOOKUP()`,
        );
      }

      case 'unary': {
        const val = evalExpr(expr.arg, table, row);
        if (expr.op === '-') return -toNumber(val, 'unary -');
        if (expr.op === '+') return toNumber(val, 'unary +');
        if (expr.op === '!') return !toBoolean(val);
        throw new FormulaEvalError('#ERR', `Unsupported unary operator '${expr.op}'`);
      }

      case 'binary': {
        const left = evalExpr(expr.left, table, row);
        const right = evalExpr(expr.right, table, row);
        switch (expr.op) {
          case '+':
            return toNumber(left, '+') + toNumber(right, '+');
          case '-':
            return toNumber(left, '-') - toNumber(right, '-');
          case '*':
            return toNumber(left, '*') * toNumber(right, '*');
          case '/': {
            const denom = toNumber(right, '/');
            if (denom === 0) {
              throw new FormulaEvalError('#DIV/0!', 'Division by zero');
            }
            return toNumber(left, '/') / denom;
          }
          case '%': {
            const denom = toNumber(right, '%');
            if (denom === 0) {
              throw new FormulaEvalError('#DIV/0!', 'Modulo by zero');
            }
            return toNumber(left, '%') % denom;
          }
          case '^':
            return Math.pow(toNumber(left, '^'), toNumber(right, '^'));
          case '&':
            return `${left ?? ''}${right ?? ''}`;
          case '=':
          case '==':
            return scalarEquals(left, right);
          case '!=':
          case '<>':
            return !scalarEquals(left, right);
          case '<':
            return compareScalars(left, right) < 0;
          case '<=':
            return compareScalars(left, right) <= 0;
          case '>':
            return compareScalars(left, right) > 0;
          case '>=':
            return compareScalars(left, right) >= 0;
          default:
            throw new FormulaEvalError('#ERR', `Unsupported operator '${expr.op}'`);
        }
      }

      case 'call':
        return evalCall(expr.name, expr.args, table, row);
    }
  }

  function evalCall(
    fnName: string,
    args: readonly Expr[],
    table: GristTable,
    row: RowRecord,
  ): CellScalar {
    switch (fnName) {
      case 'IF': {
        if (args.length < 2 || args.length > 3) {
          throw new FormulaEvalError('#ERR', 'IF(cond, thenVal, elseVal) requires 2 or 3 arguments');
        }
        const cond = toBoolean(evalExpr(args[0], table, row));
        if (cond) return evalExpr(args[1], table, row);
        return args[2] ? evalExpr(args[2], table, row) : null;
      }

      case 'AND': {
        if (args.length === 0) throw new FormulaEvalError('#ERR', 'AND() requires at least 1 argument');
        for (const arg of args) {
          if (!toBoolean(evalExpr(arg, table, row))) return false;
        }
        return true;
      }

      case 'OR': {
        if (args.length === 0) throw new FormulaEvalError('#ERR', 'OR() requires at least 1 argument');
        for (const arg of args) {
          if (toBoolean(evalExpr(arg, table, row))) return true;
        }
        return false;
      }

      case 'NOT': {
        if (args.length !== 1) throw new FormulaEvalError('#ERR', 'NOT(expr) requires 1 argument');
        return !toBoolean(evalExpr(args[0], table, row));
      }

      case 'ROUND': {
        if (args.length < 1 || args.length > 2) {
          throw new FormulaEvalError('#ERR', 'ROUND(expr, digits?) requires 1 or 2 arguments');
        }
        const val = toNumber(evalExpr(args[0], table, row), 'ROUND');
        const digits = args[1] ? Math.round(toNumber(evalExpr(args[1], table, row), 'ROUND digits')) : 0;
        const factor = Math.pow(10, Math.max(0, Math.min(10, digits)));
        return Math.round((val + Number.EPSILON) * factor) / factor;
      }

      case 'ABS': {
        if (args.length !== 1) throw new FormulaEvalError('#ERR', 'ABS(x) requires 1 argument');
        return Math.abs(toNumber(evalExpr(args[0], table, row), 'ABS'));
      }

      case 'FLOOR': {
        if (args.length !== 1) throw new FormulaEvalError('#ERR', 'FLOOR(x) requires 1 argument');
        return Math.floor(toNumber(evalExpr(args[0], table, row), 'FLOOR'));
      }

      case 'CEIL': {
        if (args.length !== 1) throw new FormulaEvalError('#ERR', 'CEIL(x) requires 1 argument');
        return Math.ceil(toNumber(evalExpr(args[0], table, row), 'CEIL'));
      }

      case 'COALESCE': {
        for (const arg of args) {
          const val = evalExpr(arg, table, row);
          if (val !== null && val !== '') return val;
        }
        return null;
      }

      case 'CONCAT': {
        return args.map((a) => `${evalExpr(a, table, row) ?? ''}`).join('');
      }

      case 'UPPER': {
        if (args.length !== 1) throw new FormulaEvalError('#ERR', 'UPPER(s) requires 1 argument');
        return String(evalExpr(args[0], table, row) ?? '').toUpperCase();
      }

      case 'LOWER': {
        if (args.length !== 1) throw new FormulaEvalError('#ERR', 'LOWER(s) requires 1 argument');
        return String(evalExpr(args[0], table, row) ?? '').toLowerCase();
      }

      case 'LEN': {
        if (args.length !== 1) throw new FormulaEvalError('#ERR', 'LEN(s) requires 1 argument');
        return String(evalExpr(args[0], table, row) ?? '').length;
      }

      case 'SUM':
      case 'AVG':
      case 'AVERAGE':
      case 'MIN':
      case 'MAX':
      case 'COUNT': {
        if (args.length === 0) {
          throw new FormulaEvalError('#ERR', `${fnName}() requires at least 1 argument`);
        }

        // Single column/member argument: aggregate across all rows of the table
        let values: CellScalar[];
        if (args.length === 1) {
          const colTarget = extractColumnTarget(args[0], table);
          if (colTarget) {
            values = resolveColumnValues(colTarget.table, colTarget.colName);
          } else {
            values = [evalExpr(args[0], table, row)];
          }
        } else {
          values = args.map((arg) => evalExpr(arg, table, row));
        }

        if (fnName === 'COUNT') {
          return values.filter((v) => v !== null && v !== '').length;
        }

        const nums = values
          .map((v) => toNumericOrNull(v))
          .filter((n): n is number => n !== null);

        if (fnName === 'SUM') {
          return nums.reduce((acc, v) => acc + v, 0);
        }
        if (fnName === 'AVG' || fnName === 'AVERAGE') {
          if (nums.length === 0) return 0;
          return nums.reduce((acc, v) => acc + v, 0) / nums.length;
        }
        if (fnName === 'MIN') {
          if (nums.length === 0) return 0;
          return Math.min(...nums);
        }
        if (fnName === 'MAX') {
          if (nums.length === 0) return 0;
          return Math.max(...nums);
        }
        return 0;
      }

      case 'LOOKUP': {
        if (args.length !== 4) {
          throw new FormulaEvalError(
            '#ERR',
            'LOOKUP(Table, keyCol, keyVal, returnCol) requires 4 arguments',
          );
        }
        const targetTableName = resolveNameArg(args[0], table, row, 'table');
        const keyColName = resolveNameArg(args[1], table, row, 'column');
        const keyVal = evalExpr(args[2], table, row);
        const returnColName = resolveNameArg(args[3], table, row, 'column');

        const targetTable = findTable(workbook, targetTableName);
        if (!targetTable) {
          throw new FormulaEvalError('#ERR', `LOOKUP: unknown table '${targetTableName}'`);
        }
        const keyIsId = keyColName.toLowerCase() === 'id';
        const keyCol = keyIsId ? null : findColumn(targetTable, keyColName);
        if (!keyIsId && !keyCol) {
          throw new FormulaEvalError(
            '#ERR',
            `LOOKUP: unknown key column '${keyColName}' in '${targetTable.name}'`,
          );
        }
        const returnIsId = returnColName.toLowerCase() === 'id';
        const returnCol = returnIsId ? null : findColumn(targetTable, returnColName);
        if (!returnIsId && !returnCol) {
          throw new FormulaEvalError(
            '#ERR',
            `LOOKUP: unknown return column '${returnColName}' in '${targetTable.name}'`,
          );
        }

        for (const candidateRow of targetTable.rows) {
          let candidateKey: CellScalar;
          if (keyIsId) {
            candidateKey = candidateRow.id;
          } else {
            const evaluatedKey = evalCell(targetTable, candidateRow, keyCol!);
            if (evaluatedKey.error) continue;
            candidateKey = evaluatedKey.value;
          }
          if (scalarEquals(candidateKey, keyVal)) {
            if (returnIsId) return candidateRow.id;
            const evaluatedRet = evalCell(targetTable, candidateRow, returnCol!);
            if (evaluatedRet.error) {
              throw new FormulaEvalError(
                evaluatedRet.error,
                evaluatedRet.errorDetail ?? evaluatedRet.error,
              );
            }
            return evaluatedRet.value;
          }
        }
        return null;
      }

      case 'SUMIF': {
        if (args.length !== 4) {
          throw new FormulaEvalError(
            '#ERR',
            'SUMIF(Table, matchCol, matchVal, sumCol) requires 4 arguments',
          );
        }
        const targetTableName = resolveNameArg(args[0], table, row, 'table');
        const matchColName = resolveNameArg(args[1], table, row, 'column');
        const matchVal = evalExpr(args[2], table, row);
        const sumColName = resolveNameArg(args[3], table, row, 'column');

        const targetTable = findTable(workbook, targetTableName);
        if (!targetTable) {
          throw new FormulaEvalError('#ERR', `SUMIF: unknown table '${targetTableName}'`);
        }
        const matchIsId = matchColName.toLowerCase() === 'id';
        const matchCol = matchIsId ? null : findColumn(targetTable, matchColName);
        if (!matchIsId && !matchCol) {
          throw new FormulaEvalError(
            '#ERR',
            `SUMIF: unknown column '${matchColName}' in '${targetTable.name}'`,
          );
        }
        const sumCol = findColumn(targetTable, sumColName);
        if (!sumCol) {
          throw new FormulaEvalError(
            '#ERR',
            `SUMIF: unknown sum column '${sumColName}' in '${targetTable.name}'`,
          );
        }

        const aggKey = `agg:${targetTable.id}:${sumCol.id}`;
        if (aggVisiting.has(aggKey)) {
          throw new FormulaEvalError(
            '#CYCLE!',
            `Circular SUMIF reference on ${targetTable.name}.${sumCol.name}`,
          );
        }
        aggVisiting.add(aggKey);
        try {
          let total = 0;
          for (const candidateRow of targetTable.rows) {
            const candidateKey = matchIsId
              ? candidateRow.id
              : evalCell(targetTable, candidateRow, matchCol!).value;
            if (scalarEquals(candidateKey, matchVal)) {
              const res = evalCell(targetTable, candidateRow, sumCol);
              if (res.error) {
                throw new FormulaEvalError(res.error, res.errorDetail ?? res.error);
              }
              const n = toNumericOrNull(res.value);
              if (n !== null) total += n;
            }
          }
          return total;
        } finally {
          aggVisiting.delete(aggKey);
        }
      }

      case 'COUNTIF': {
        if (args.length !== 3) {
          throw new FormulaEvalError(
            '#ERR',
            'COUNTIF(Table, matchCol, matchVal) requires 3 arguments',
          );
        }
        const targetTableName = resolveNameArg(args[0], table, row, 'table');
        const matchColName = resolveNameArg(args[1], table, row, 'column');
        const matchVal = evalExpr(args[2], table, row);

        const targetTable = findTable(workbook, targetTableName);
        if (!targetTable) {
          throw new FormulaEvalError('#ERR', `COUNTIF: unknown table '${targetTableName}'`);
        }
        const matchIsId = matchColName.toLowerCase() === 'id';
        const matchCol = matchIsId ? null : findColumn(targetTable, matchColName);
        if (!matchIsId && !matchCol) {
          throw new FormulaEvalError(
            '#ERR',
            `COUNTIF: unknown column '${matchColName}' in '${targetTable.name}'`,
          );
        }

        let count = 0;
        for (const candidateRow of targetTable.rows) {
          const candidateKey = matchIsId
            ? candidateRow.id
            : evalCell(targetTable, candidateRow, matchCol!).value;
          if (scalarEquals(candidateKey, matchVal)) count += 1;
        }
        return count;
      }

      default:
        throw new FormulaEvalError('#ERR', `Unknown function '${fnName}()'`);
    }
  }

  function evalCell(table: GristTable, row: RowRecord, col: ColumnDef): EvaluatedCell {
    if (col.type !== 'Formula') {
      const raw = Object.hasOwn(row.cells, col.id) ? row.cells[col.id] : null;
      return { value: raw ?? null };
    }

    const cacheKey = `${table.id}:${row.id}:${col.id}`;
    const cached = cellCache.get(cacheKey);
    if (cached) return cached;

    if (visiting.has(cacheKey)) {
      return {
        value: '#CYCLE!',
        error: '#CYCLE!',
        errorDetail: `Circular dependency detected while evaluating ${table.name}.${col.name}`,
      };
    }

    visiting.add(cacheKey);
    try {
      const formula = col.formula ?? '';
      const ast = getAst(formula);
      const value = evalExpr(ast, table, row);
      const result: EvaluatedCell = { value };
      cellCache.set(cacheKey, result);
      return result;
    } catch (err) {
      const evalErr =
        err instanceof FormulaEvalError
          ? err
          : new FormulaEvalError('#ERR', err instanceof Error ? err.message : String(err));
      const result: EvaluatedCell = {
        value: evalErr.code,
        error: evalErr.code,
        errorDetail: evalErr.message,
      };
      cellCache.set(cacheKey, result);
      return result;
    } finally {
      visiting.delete(cacheKey);
    }
  }

  const tablesById = new Map<string, EvaluatedTable>();

  for (const table of workbook.tables) {
    const rowsById = new Map<string, Record<string, EvaluatedCell>>();
    for (const row of table.rows) {
      const record: Record<string, EvaluatedCell> = {};
      for (const col of table.columns) {
        record[col.id] = evalCell(table, row, col);
      }
      rowsById.set(row.id, record);
    }

    const columnStats: Record<string, ColumnSummaryStats> = {};
    for (const col of table.columns) {
      let nonEmptyCount = 0;
      const nums: number[] = [];
      for (const row of table.rows) {
        const cell = rowsById.get(row.id)?.[col.id];
        const val = cell?.value ?? null;
        if (val !== null && val !== '' && !cell?.error) {
          nonEmptyCount += 1;
          if (col.type === 'Numeric' || col.type === 'Currency' || col.type === 'Formula') {
            const n = toNumericOrNull(val);
            if (n !== null) nums.push(n);
          }
        }
      }
      const sum = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) : null;
      columnStats[col.id] = {
        count: table.rows.length,
        nonEmptyCount,
        numericCount: nums.length,
        sum,
        avg: sum !== null ? sum / nums.length : null,
        min: nums.length > 0 ? Math.min(...nums) : null,
        max: nums.length > 0 ? Math.max(...nums) : null,
      };
    }

    tablesById.set(table.id, {
      tableId: table.id,
      rowsById,
      columnStats,
    });
  }

  return { tablesById };
}

// ---------------------------------------------------------------------------
// Formatting Helpers
// ---------------------------------------------------------------------------

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
  }).format(value);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
  }).format(value);
}

export function resolveReferenceLabel(
  workbook: Workbook,
  col: ColumnDef,
  refId: CellScalar,
): string {
  if (refId === null || refId === '') return '';
  if (!col.refTableId) return String(refId);
  const target = workbook.tables.find((t) => t.id === col.refTableId);
  if (!target) return String(refId);
  const row = target.rows.find((r) => r.id === String(refId));
  if (!row) return String(refId);
  const displayCol =
    (col.refDisplayCol
      ? target.columns.find((c) => c.id === col.refDisplayCol || c.name === col.refDisplayCol)
      : null) ?? target.columns.find((c) => c.type === 'Text');
  if (!displayCol) return row.id;
  const val = row.cells[displayCol.id];
  return val !== null && val !== undefined && String(val).trim() ? String(val) : row.id;
}

export function formatEvaluatedCell(
  cell: EvaluatedCell | undefined,
  col: ColumnDef,
  workbook: Workbook,
): string {
  if (!cell) return '';
  if (cell.error) return cell.error;
  const val = cell.value;
  if (val === null || val === '') return '';

  if (col.type === 'Reference') {
    return resolveReferenceLabel(workbook, col, val);
  }
  if (col.type === 'Toggle') {
    return val ? 'Yes' : 'No';
  }
  if (col.type === 'Currency' && typeof val === 'number') {
    return formatCurrency(val);
  }
  if (col.type === 'Numeric' && typeof val === 'number') {
    return formatNumber(val);
  }
  if (col.type === 'Formula' && typeof val === 'number') {
    if (col.format === 'currency') return formatCurrency(val);
    if (col.format === 'percent') return `${formatNumber(val)}%`;
    return formatNumber(val);
  }
  return String(val);
}

/**
 * Validates syntax of a formula string without evaluating against a workbook.
 */
export function validateFormulaSyntax(formula: string): { ok: true } | { ok: false; error: string } {
  try {
    parseFormulaAst(formula);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
