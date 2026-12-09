declare module "node-sql-parser/build/*.js" {
  const parser: typeof import("node-sql-parser");
  export default parser;
}
