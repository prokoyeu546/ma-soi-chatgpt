import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

type RuntimeWithDatabase = typeof globalThis & {
  __MA_SOI_ENV__?: { DB?: D1Database };
};

export function getD1() {
  const binding = (globalThis as RuntimeWithDatabase).__MA_SOI_ENV__?.DB;
  if (!binding) {
    throw new Error("Cơ sở dữ liệu của game chưa được kết nối.");
  }
  return binding;
}

export function getDb() {
  return drizzle(getD1(), { schema });
}
