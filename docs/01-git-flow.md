# 01 - Flujo Git y GitHub

Guía del workflow de Git/GitHub para **client-automation-bot**.

> **Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 · Vitest ·
> **pnpm** como gestor de paquetes.

> Esta guía está adaptada de la guía de flujo "Nimbo" (un proyecto Ionic/Angular). El
> flujo de ramas, issues y PRs es el mismo; los comandos, scripts y `.gitignore` se
> ajustaron a este stack Next.js.

---

## 🌳 Estructura de ramas

```
main (producción - protegida)
  ↑
  │ (PR al final de cada FASE)
  │
develop (integración - default)
  ↑
  │ (PRs de cada tarea)
  │
feature/[issue-number]-[descripcion] (tareas individuales)
```

- **`main`**: producción. Solo código estable y probado. Origen del deploy. Protegida:
  solo acepta PRs desde `develop`. Nunca se trabaja directo aquí.
- **`develop`**: integración. Rama por defecto y base de las `feature/*`. Siempre debe
  quedar funcional (lint + build + test OK).
- **`feature/[issue-number]-[descripcion]`**: una rama por tarea/issue, creada desde
  `develop`, fusionada de vuelta a `develop` vía PR y eliminada tras el merge.

---

## ☁️ Adaptación a Claude Code on the web

Parte del desarrollo se hace con **Claude Code on the web**, donde cada sesión trabaja
sobre una **rama de sesión** (`claude/<nombre>`) y, por seguridad, normalmente solo
puede hacer push a esa rama.

En este proyecto el usuario **autorizó explícitamente** a la sesión a crear y empujar
`develop` y ramas `feature/*`, así que el agente ejecuta el flujo completo (issues,
ramas, PRs y merge de `feature/* → develop`). El único PR que **no** se mergea solo es
`develop → main`: ese queda esperando aprobación manual.

Si en otro entorno el push a ramas no-sesión estuviera restringido, el flujo equivalente
es: el agente desarrolla en su rama de sesión y el mantenedor abre/mergea los PRs.

---

## 🤖 CI y GitHub App de Claude (T-14)

### Plantilla de PR

`.github/pull_request_template.md` precarga el cuerpo de todo PR nuevo con la
estructura obligatoria de la sección 5 de `docs/14-plan-de-trabajo.md`: **Qué
cambió**, **Por qué**, **Cómo probarlo** (checklist ejecutable, sin leer el
diff) y **Qué NO cubre**. GitHub lo aplica solo — no hace falta pasar `--body`
a mano salvo que se quiera reemplazar el contenido.

### CI (`.github/workflows/ci.yml`)

Corre en cada PR y en cada push a `develop`/`main`: `pnpm lint`, `pnpm exec tsc
--noEmit`, `pnpm test` y `pnpm build`, en ese orden — el mismo checklist que ya
se corre a mano antes de cada push (ver `docs/03-team-guide.md`).

El job levanta un contenedor de **Postgres 16 como servicio** y expone
`TEST_DATABASE_URL` apuntándole. Con eso, `supabase/tests/rls.test.ts` (T-03) y
`supabase/tests/cascade.test.ts` (T-08) — que corren las migraciones reales de
`supabase/migrations/` y se saltan solos si no hay `TEST_DATABASE_URL` (ver
`docs/06-testing-guide.md`) — dejan de saltarse y quedan cubiertos por el mismo
`pnpm test`, sin un paso aparte.

### Habilitar `@claude` en issues y PRs

La GitHub Action que responde a menciones de `@claude` en issues y PRs
**no se instala desde este repo**: se activa una sola vez, desde Claude Code,
con:

```
/install-github-app
```

Ese comando instala la GitHub App en `daniell41-dev/client-automation-bot`,
guarda la API key como secret del repo y agrega el workflow correspondiente.
Solo lo corre el mantenedor (necesita autorizar la app en GitHub); no es parte
de `pnpm install` ni de la CI de arriba.

---

## 🏷️ Versiones y releases

`main` es lo que corre en producción, y cada pase de `develop → main` es una versión con
número y etiqueta. El VPS despliega **etiquetas** (`v1.2.0`), nunca la punta de una
rama: así siempre se sabe qué versión está corriendo y volver atrás es desplegar la
etiqueta anterior.

Número `MAYOR.MENOR.PARCHE` ([versionado semántico](https://semver.org/lang/es/)):

| Cambia | Cuándo | Ejemplo |
| --- | --- | --- |
| PARCHE (`1.0.1`) | Solo arreglos, nada nuevo para la dueña | El bot sumaba mal el domicilio |
| MENOR (`1.1.0`) | Algo nuevo que no rompe lo que ya hay | Recordatorio de citas |
| MAYOR (`2.0.0`) | Algo que obliga a los negocios a cambiar cómo usan Nexo, o una migración que no se puede deshacer | Cambio del plan de precios en la app |

Pasos de un release:

1. En una rama desde `develop`: subir `version` en `package.json` y agregar la sección
   `## [X.Y.Z] — fecha` en `CHANGELOG.md`. PR a `develop`.
2. PR `develop → main` con el título `release: vX.Y.Z`. Lo aprueba el dueño del repo.
3. **Al mergearlo, el workflow "Release" (`.github/workflows/release.yml`, T-227) hace
   solo el resto:** crea la etiqueta anotada `vX.Y.Z` sobre el merge, publica la Release
   con la sección del CHANGELOG (los `### ` pasan a `## `) y:
   - si la versión **no** trae migraciones nuevas desde la etiqueta anterior, lanza
     "Desplegar" con esa etiqueta;
   - si **sí** trae, no despliega: el resumen de la corrida (Actions → "Release") lista
     las migraciones. Se corren en Supabase y después Actions → "Desplegar" →
     **Run workflow** → `vX.Y.Z` (`docs/19-vps.md` §6).

Detalles del workflow:

- Corre en cualquier push a `main`. Si la etiqueta y la Release de la versión de
  `package.json` ya existen, no hace nada y termina en verde; nunca mueve una etiqueta.
- Si falta la sección del CHANGELOG, falla **antes** de crear la etiqueta.
- Si ya hay una Release en **borrador** para esa versión (por ejemplo, con notas escritas
  a mano), publica ese borrador con sus notas en vez de crear otra.
- Para reintentar una corrida que falló a medias: Actions → "Release" → **Run workflow**
  (sobre `main`).
- Hace falta que el repo deje a Actions escribir: los permisos `contents: write` y
  `actions: write` están declarados en el workflow, y GitHub los respeta salvo que
  Settings → Actions → General → "Workflow permissions" esté bloqueado por la
  organización (en un repo personal no pasa).

Si alguna vez hay que hacerlo a mano (por ejemplo, Actions caído):

```bash
git checkout main && git pull origin main
git tag -a vX.Y.Z -m "Aurela vX.Y.Z"
git push origin vX.Y.Z
```

y en GitHub → Releases → "Draft a new release" con esa etiqueta, pegando la sección del
changelog. Publicarla a mano sí dispara "Desplegar" sola: correr antes las migraciones.

---

## 🔄 Flujo de trabajo por fase

```
┌──────────────────────────────────────┐
│  1. INICIO DE FASE / FEATURE         │
│  - Crear issues de cada tarea        │
└──────────────┬───────────────────────┘
               ▼
┌──────────────────────────────────────┐
│  2. POR CADA TAREA                   │
│  a) (issue ya creado)                │
│  b) Crear/usar rama feature          │
│  c) Desarrollar                      │
│  d) Commit (Closes #N) y push        │
│  e) PR feature → develop             │
│  f) Review + merge                   │
└──────────────┬───────────────────────┘
               ▼
┌──────────────────────────────────────┐
│  3. FIN DE FASE                      │
│  - pnpm lint + build + test          │
│  - PR develop → main                 │
│  - ⚠️ DETENER · 📢 NOTIFICAR · ⏸️ ESPERAR │
└──────────────┬───────────────────────┘
               ▼
┌──────────────────────────────────────┐
│  4. DESPUÉS DE APROBACIÓN            │
│  - Merge PR develop → main           │
└──────────────────────────────────────┘
```

En este repo, una **feature** agrupa varios issues (pasos) y se mergea a `develop` con un
PR. Cuando se completan todas las features del MVP se abre el PR final `develop → main`.

---

## 📝 Comandos detallados

### Por cada tarea

#### 1. Partir de `develop` actualizado

```bash
git checkout develop
git pull origin develop
```

#### 2. Crear issue de tarea (GitHub)

Vía la UI de GitHub o la API. Anota el número (ej. `#7`). Estructura sugerida:

```
## Objetivo
Qué se implementa.
## Archivos
- src/core/...
## Criterios de aceptación
- [ ] Funcionalidad implementada
- [ ] Sin errores de TypeScript / lint
- [ ] Tests en verde (si aplica)
```

#### 3. Crear rama feature

```bash
git checkout -b feature/7-templating
git branch --show-current
```

**Nomenclatura:** `feature/` + número de issue + descripción corta en minúsculas con
guiones.

#### 4. Desarrollar y commitear (Conventional Commits)

```bash
git add .
git commit -m "feat: add templating engine for message rendering

Closes #7"
```

#### 5. Push

```bash
git push -u origin feature/7-templating   # primera vez
git push                                   # siguientes
```

#### 6. Pull Request a `develop`

```bash
# Con GitHub CLI (si está disponible)
gh pr create --base develop --head feature/7-templating \
  --title "feat: templating engine"
```

Sin `--body`, GitHub precarga `.github/pull_request_template.md` (ver más arriba)
— completar ahí "Qué cambió", "Por qué", "Cómo probarlo" y "Qué NO cubre" antes
de abrir el PR.

> En Claude Code on the web los PRs se crean con las herramientas de GitHub (MCP); el
> resultado es el mismo.

#### 7. Review y merge

Checklist de auto-review:

```markdown
## Funcionalidad
- [ ] El código hace lo que dice
- [ ] pnpm lint / build / test en verde
- [ ] Sin console.log de debug
## Arquitectura
- [ ] core/ no importa next/* ni SDK de Meta
- [ ] Lógica específica de cliente vive en businesses/, no en core/
## Git
- [ ] Conventional Commits
- [ ] PR asociado al issue (Closes #N)
```

Merge a `develop` y limpieza:

```bash
git checkout develop
git pull origin develop
git branch -d feature/7-templating
```

### Fin de fase: PR `develop → main`

```bash
git checkout develop && git pull origin develop
pnpm install        # si cambiaron dependencias
pnpm lint
pnpm test
pnpm build
```

Luego se crea el PR `develop → main` y:

#### ⚠️ DETENER · 📢 NOTIFICAR · ⏸️ ESPERAR

**No se mergea `develop → main` automáticamente.** Se notifica y se espera la aprobación
manual del mantenedor, que revisa código, app y que todas las tareas estén completas.
Tras la aprobación, recién ahí se mergea.

---

## 🛠️ Comandos de referencia rápida

### Git

```bash
git status
git branch -a
git checkout -b nombre-rama
git diff [archivo]
git log --oneline --graph --all
git pull origin develop
```

### pnpm (Next.js)

```bash
pnpm install              # instalar dependencias
pnpm dev                  # dev server → http://localhost:3000
pnpm build                # build de producción
pnpm lint                 # ESLint
pnpm test                 # Vitest (tests del core)
pnpm sim "mensaje"        # simulador offline del bot
```

> ⚠️ **Usa siempre `pnpm`, nunca `npm` ni `yarn`.** El lockfile es `pnpm-lock.yaml`.

---

## 🔧 Problemas comunes

### Merge conflicts

```bash
git status
# resolver marcadores <<<<<<, ======, >>>>>>
git add archivo-resuelto.ts
git commit
git push
```

### Actualizar tu rama con cambios de develop

```bash
git fetch origin
git rebase origin/develop      # o: git merge origin/develop
git push --force-with-lease
```

### Corregir el último commit

```bash
git commit --amend -m "mensaje correcto"
git push --force-with-lease    # solo si ya habías hecho push
```

### Deshacer el último commit (local)

```bash
git reset --soft HEAD~1    # mantiene cambios
git reset --hard HEAD~1    # descarta cambios
```

---

## 🎯 Buenas prácticas

### ✅ HACER
- Commits frecuentes y descriptivos (Conventional Commits)
- Una rama por tarea (no mezclar)
- PRs pequeños y enfocados
- `pnpm lint && pnpm test && pnpm build` antes de push
- Mantener `develop` siempre funcional
- Cerrar issues con `Closes #N`

### ❌ NO HACER
- Trabajar directo en `develop` o `main`
- PRs gigantes con varias funcionalidades
- Mensajes vagos ("fix", "update", "wip")
- Push de código que no compila
- Mezclar `npm`/`yarn` con `pnpm`
- Force push a `develop` o `main`

---

## 📝 Conventional Commits

```
<tipo>: <descripción corta>

[cuerpo opcional con el porqué]

[Closes #N]
```

Tipos: `feat` · `fix` · `docs` · `style` · `refactor` · `test` · `chore`.

Ejemplos en este stack:

```
feat: add WhatsApp Cloud API send adapter
fix: normalize phone number in incoming message parser
refactor: extract lead state machine into its own module
test: add unit tests for follow-up scheduling
docs: document webhook signature verification
chore: configure Vitest and add test/sim scripts
```

---

## 🔐 Seguridad

### `.gitignore` esencial (Next.js)

```gitignore
# dependencies
/node_modules
# next.js
/.next/
/out/
# testing
/coverage
# datos locales del bot (leads en JSON)
/data
# variables de entorno con secretos
.env*
```

### ⚠️ NUNCA commitear
- ❌ Tokens / API keys / secretos (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`…)
- ❌ El archivo `.env.local`
- ❌ La carpeta `/data` con leads reales de clientes

Los secretos van en `.env.local` (gitignored). El repo solo trae `.env.example` con las
claves vacías. Ver [`05-whatsapp-setup.md`](./05-whatsapp-setup.md).

---

## 📞 Ayuda

- Git: https://git-scm.com/doc
- GitHub Flow: https://docs.github.com/en/get-started/using-github/github-flow
- Conventional Commits: https://www.conventionalcommits.org/
- pnpm: https://pnpm.io/
- Next.js: https://nextjs.org/docs

**¡Éxito con el flujo! 🚀** Un flujo limpio hace el desarrollo más fácil y el código más
mantenible.
