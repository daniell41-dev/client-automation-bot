/**
 * Test de integración de Row Level Security: dos clientes, cada uno con un
 * rubro asignado, contra las políticas REALES de `supabase/migrations/`.
 *
 * Corre las migraciones (0001 → 0008) tal cual se aplicarían en Supabase,
 * con un shim mínimo de `auth` (ver `00-auth-shim.sql`) para poder
 * simular `auth.uid()` sin levantar el stack completo. Sin esto, un bug como
 * el de T-03 (columnas sin calificar que Postgres resuelve contra la tabla
 * equivocada) es indetectable leyendo el SQL: hay que ejecutarlo.
 *
 * Requiere `TEST_DATABASE_URL` apuntando a una base DESCARTABLE (se borra y
 * recrea el schema `public`/`auth` en cada corrida). Sin esa variable el
 * test se salta — `pnpm test` sigue verde en cualquier máquina sin Postgres.
 * Ver docs/06-testing-guide.md para cómo levantar una base de prueba.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { loadEnvLocal } from "../../scripts/load-env";
import { acquireScratchDbLock } from "./scratch-db-lock";

loadEnvLocal();

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const MIGRATIONS_DIR = join(__dirname, "..", "migrations");

function readSql(dir: string, file: string): string {
  return readFileSync(join(dir, file), "utf-8");
}

/** Corre SQL como dueño de las tablas (bypassa RLS) — setup, seed y DDL. */
async function adminQuery(sql: string, params?: unknown[]): Promise<void> {
  const client = new Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query(sql, params as unknown[]);
  } finally {
    await client.end();
  }
}

/**
 * Corre una query CON RLS activo, como la correría PostgREST autenticado con
 * el JWT de `userId` (o como `anon` si `userId` es `null`). Conexión nueva
 * por llamada a propósito: el rol y el GUC del JWT son de sesión, y así no
 * se arrastran de una llamada a la siguiente.
 */
async function queryAs<T extends Record<string, unknown> = Record<string, unknown>>(
  userId: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = new Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query(`set role ${userId ? "authenticated" : "anon"}`);
    if (userId) {
      await client.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
    }
    // Como PostgREST: toda request por la API lleva el rol en el JWT (T-127).
    await client.query("select set_config('request.jwt.claim.role', $1, false)", [
      userId ? "authenticated" : "anon",
    ]);
    const result = await client.query(sql, params);
    return result.rows as T[];
  } finally {
    await client.end();
  }
}

const CLIENTE_A = randomUUID();
const CLIENTE_B = randomUUID();
const RUBRO_A = randomUUID();
const RUBRO_B = randomUUID();
const LEAD_A = randomUUID();
const LEAD_B = randomUUID();
const ADMIN = randomUUID();

describe.skipIf(!TEST_DATABASE_URL)("RLS: rubros, negocios y leads (supabase/migrations)", () => {
  let releaseLock: () => Promise<void>;

  beforeAll(async () => {
    // Serializa contra cascade.test.ts: comparten la misma base descartable
    // (ver scratch-db-lock.ts).
    releaseLock = await acquireScratchDbLock(TEST_DATABASE_URL);

    // Base desechable: recrea `public`/`auth` desde cero en cada corrida.
    await adminQuery(`
      drop schema if exists public cascade;
      drop schema if exists auth cascade;
      create schema public;
    `);
    await adminQuery(readSql(__dirname, "00-auth-shim.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0001_schema_inicial.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0002_sesiones_cliente.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0003_fix_rls.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0004_mensajes_procesados.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0005_uso_ia.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0006_negocio_id_fk.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0007_cita_fechas.sql"));
    await adminQuery(readSql(MIGRATIONS_DIR, "0008_leads_own_update.sql"));
    // T-127: solo depende de `negocios` y de `is_admin()` (0001).
    await adminQuery(readSql(MIGRATIONS_DIR, "0032_planes.sql"));
    // T-237: solo depende de `negocios` y de `is_admin()` (0001).
    await adminQuery(readSql(MIGRATIONS_DIR, "0041_turnos_ia.sql"));
    await adminQuery(readSql(__dirname, "01-grants.sql"));

    // Dos clientes; cada uno con SOLO su propio rubro asignado.
    await adminQuery(
      `insert into auth.users (id, email) values ($1, 'a@test.local'), ($2, 'b@test.local'), ($3, 'admin@test.local')`,
      [CLIENTE_A, CLIENTE_B, ADMIN],
    );
    await adminQuery(`update public.profiles set role = 'admin' where id = $1`, [ADMIN]);
    await adminQuery(
      `insert into public.rubros (id, slug, nombre, template) values
         ($1, 'rls-rubro-a', 'Rubro A', '{}'::jsonb),
         ($2, 'rls-rubro-b', 'Rubro B', '{}'::jsonb)`,
      [RUBRO_A, RUBRO_B],
    );
    await adminQuery(
      `insert into public.asignaciones (user_id, rubro_id) values ($1, $2), ($3, $4)`,
      [CLIENTE_A, RUBRO_A, CLIENTE_B, RUBRO_B],
    );

    // Un negocio por cliente, y un lead ya agendado en cada uno — para probar
    // `leads_own_update` (0008, T-20): A solo puede tocar SU lead.
    await adminQuery(
      `insert into public.negocios (owner_id, rubro_id, slug, config) values
         ($1, $2, 'rls-negocio-a', '{}'::jsonb),
         ($3, $4, 'rls-negocio-b', '{}'::jsonb)`,
      [CLIENTE_A, RUBRO_A, CLIENTE_B, RUBRO_B],
    );
    await adminQuery(
      `insert into public.leads
         (id, business_slug, channel, contact, state, stage, created_at, updated_at, last_inbound_at)
       values
         ($1, 'rls-negocio-a', 'whatsapp', '5730000001', 'agendado', 'datos_completos', now(), now(), now()),
         ($2, 'rls-negocio-b', 'whatsapp', '5730000002', 'agendado', 'datos_completos', now(), now(), now())`,
      [LEAD_A, LEAD_B],
    );
  });

  afterAll(async () => {
    await adminQuery(`
      drop schema if exists public cascade;
      drop schema if exists auth cascade;
    `);
    await releaseLock();
  });

  describe("rubros y negocios", () => {
    it("el cliente A lee el rubro que tiene asignado (antes de 0003: 0 filas)", async () => {
      const rows = await queryAs(CLIENTE_A, "select id from public.rubros where id = $1", [RUBRO_A]);
      expect(rows).toHaveLength(1);
    });

    it("el cliente A NO ve el rubro asignado solo a B", async () => {
      const rows = await queryAs(CLIENTE_A, "select id from public.rubros where id = $1", [RUBRO_B]);
      expect(rows).toHaveLength(0);
    });

    it("el cliente A NO puede crear un negocio en el rubro de B (antes de 0003: sí podía)", async () => {
      await expect(
        queryAs(
          CLIENTE_A,
          `insert into public.negocios (owner_id, rubro_id, slug, config) values ($1, $2, $3, '{}'::jsonb)`,
          [CLIENTE_A, RUBRO_B, `robado-${randomUUID()}`],
        ),
      ).rejects.toThrow(/row-level security/i);
    });

    it("el cliente A SÍ puede crear un negocio en su propio rubro (el fix no rompe el caso legítimo)", async () => {
      const slug = `propio-${randomUUID()}`;
      await queryAs(
        CLIENTE_A,
        `insert into public.negocios (owner_id, rubro_id, slug, config) values ($1, $2, $3, '{}'::jsonb)`,
        [CLIENTE_A, RUBRO_A, slug],
      );
      const rows = await queryAs(CLIENTE_A, "select id from public.negocios where slug = $1", [slug]);
      expect(rows).toHaveLength(1);
    });
  });

  describe("leads_own_update (0008, T-20)", () => {
    it("el dueño A puede actualizar SU propio lead (marcarAtendido)", async () => {
      const rows = await queryAs(
        CLIENTE_A,
        "update public.leads set state = 'recurrente', stage = 'inicio' where id = $1 returning state",
        [LEAD_A],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].state).toBe("recurrente");
    });

    it("el dueño A NO puede tocar el lead de B (RLS lo excluye del update: 0 filas, sin error)", async () => {
      const rows = await queryAs(
        CLIENTE_A,
        "update public.leads set state = 'recurrente' where id = $1 returning id",
        [LEAD_B],
      );
      expect(rows).toHaveLength(0);

      // El lead de B sigue intacto (lo confirma su propio dueño).
      const deB = await queryAs(CLIENTE_B, "select state from public.leads where id = $1", [LEAD_B]);
      expect(deB[0].state).toBe("agendado");
    });

    it("el dueño B SÍ puede actualizar el suyo (el fix no rompe el caso legítimo)", async () => {
      const rows = await queryAs(
        CLIENTE_B,
        "update public.leads set state = 'recurrente', stage = 'inicio' where id = $1 returning state",
        [LEAD_B],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].state).toBe("recurrente");
    });
  });

  describe("registro de turnos (0041, T-237)", () => {
    beforeAll(async () => {
      await adminQuery(
        `insert into public.turnos_ia (negocio_id, contacto, canal, mensaje, respuesta, modo)
         select id, '5730000001', 'whatsapp', 'hola', 'buenas', 'agente' from public.negocios where slug = 'rls-negocio-a'`,
      );
    });

    it("el admin ve los turnos", async () => {
      const rows = await queryAs(ADMIN, "select contacto from public.turnos_ia");
      expect(rows).toHaveLength(1);
    });

    it("la dueña NO ve los turnos de su propio negocio (son datos para revisar la IA, solo admin)", async () => {
      expect(await queryAs(CLIENTE_A, "select id from public.turnos_ia")).toHaveLength(0);
      expect(await queryAs(null, "select id from public.turnos_ia")).toHaveLength(0);
    });

    it("nadie escribe turnos con su sesión: solo el bot, con la service role", async () => {
      await expect(
        queryAs(
          CLIENTE_A,
          `insert into public.turnos_ia (negocio_id, contacto, canal, modo)
           select id, '57', 'whatsapp', 'agente' from public.negocios where slug = 'rls-negocio-a'`,
        ),
      ).rejects.toThrow(/row-level security/i);
    });
  });

  describe("plan del negocio (0032, T-127)", () => {
    it("la dueña NO puede subirse el plan llamando a la API con su sesión", async () => {
      await expect(
        queryAs(CLIENTE_A, "update public.negocios set plan = 'premium' where slug = 'rls-negocio-a'"),
      ).rejects.toThrow(/Solo el administrador/);
    });

    it("la dueña sí puede seguir guardando el resto de su negocio (el config)", async () => {
      const rows = await queryAs(
        CLIENTE_A,
        `update public.negocios set config = '{"name":"A"}'::jsonb where slug = 'rls-negocio-a' returning plan`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].plan).toBe("plus");
    });

    it("un negocio que crea la dueña nace en Plus aunque mande otro plan", async () => {
      const rows = await queryAs(
        CLIENTE_A,
        `insert into public.negocios (owner_id, rubro_id, slug, config, plan)
         values ($1, $2, 'rls-negocio-plan', '{}'::jsonb, 'premium') returning plan`,
        [CLIENTE_A, RUBRO_A],
      );
      expect(rows[0].plan).toBe("plus");
    });

    it("el admin sí cambia el plan", async () => {
      const rows = await queryAs(
        ADMIN,
        "update public.negocios set plan = 'premium' where slug = 'rls-negocio-b' returning plan",
      );
      expect(rows[0].plan).toBe("premium");
    });

    it("un plan que no existe lo rechaza la base", async () => {
      await expect(
        queryAs(ADMIN, "update public.negocios set plan = 'gold' where slug = 'rls-negocio-b'"),
      ).rejects.toThrow();
    });
  });
});
