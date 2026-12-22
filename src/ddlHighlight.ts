export type DdlTokenKind = "comment" | "ident" | "str" | "kw" | "plain";

export type DdlToken = {
  kind: DdlTokenKind;
  value: string;
};

export const DDL_KEYWORDS = new Set([
  "CREATE", "TABLE", "IF", "NOT", "EXISTS", "PRIMARY", "KEY", "UNIQUE", "INDEX",
  "FOREIGN", "REFERENCES", "CONSTRAINT", "AUTO_INCREMENT", "DEFAULT", "NULL",
  "COMMENT", "ENGINE", "CHARSET", "COLLATE", "CHARACTER", "SET", "ON", "UPDATE",
  "DELETE", "CASCADE", "RESTRICT", "UNSIGNED", "ZEROFILL", "CHECK", "ENUM",
  "INT", "INTEGER", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT", "VARCHAR",
  "CHAR", "TEXT", "MEDIUMTEXT", "LONGTEXT", "JSON", "DATETIME", "TIMESTAMP",
  "DATE", "TIME", "DECIMAL", "FLOAT", "DOUBLE", "BLOB", "BOOLEAN", "BOOL",
  "CURRENT_TIMESTAMP", "ROW_FORMAT", "USING", "BTREE", "HASH", "KEY_BLOCK_SIZE",
]);

const DDL_TOKEN_RE =
  /(\/\*[\s\S]*?\*\/|--[^\n]*|`(?:``|[^`])*`|"(?:""|[^"])*"|'(?:''|\\.|[^'\\])*'|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

export const MAX_DDL_HIGHLIGHT_LENGTH = 100_000;

export function tokenizeDdl(ddl: string): DdlToken[] {
  if (ddl.length > MAX_DDL_HIGHLIGHT_LENGTH) {
    return [{ kind: "plain", value: ddl }];
  }
  const parts = ddl.split(DDL_TOKEN_RE);
  const tokens: DdlToken[] = [];
  for (const tok of parts) {
    if (!tok) continue;
    if (tok.startsWith("--") || tok.startsWith("/*")) {
      tokens.push({ kind: "comment", value: tok });
    } else if (tok.startsWith("`") || tok.startsWith('"')) {
      tokens.push({ kind: "ident", value: tok });
    } else if (tok.startsWith("'")) {
      tokens.push({ kind: "str", value: tok });
    } else if (DDL_KEYWORDS.has(tok.toUpperCase())) {
      tokens.push({ kind: "kw", value: tok });
    } else {
      tokens.push({ kind: "plain", value: tok });
    }
  }
  return tokens;
}
