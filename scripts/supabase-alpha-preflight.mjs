#!/usr/bin/env node
/**
 * Read-only migration preflight. No network, database access or credentials.
 * This does NOT establish that any migration is deployed or that RLS works.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

export const MIGRATIONS = Object.freeze([
  "20261110_ate_workspace_poc.sql",
  "20261124_ate_personal_sync.sql",
  "20261124_ate_personal_sync_recovery_inspect.sql",
  "20261124_ate_workspace_realtime_hints.sql",
  "20261124_ate_workspace_durable_history.sql",
  "20261124_ate_workspace_checkpoint_recovery.sql",
  "20261125_ate_workspace_member_revoke.sql",
  "20261125_ate_personal_file_sync.sql",
  "20261206_ate_workspace_task_review.sql",
  "20261207_ate_workspace_task_comments.sql",
  "20261208_ate_workspace_task_checklist.sql",
  "20261209_ate_workspace_milestones.sql",
  "20261210_ate_workspace_availability.sql",
  "20261211_ate_workspace_task_participants.sql",
  "20261212_ate_workspace_knowledge_shares.sql",
  "20261213_ate_workspace_files.sql",
  "20261214_ate_workspace_task_attachments.sql",
  "20261215_ate_workspace_knowledge_editing.sql",
  "20261216_ate_workspace_knowledge_collections.sql",
  "20261217_ate_workspace_message_attachments.sql",
  "20261218_ate_workspace_voluntary_leave.sql",
  "20261219_ate_workspace_text_receipts.sql",
  "20261220_ate_workspace_task_lead.sql",
]);
const DANGEROUS = [
  [/\bdrop\s+schema\s+public\b/i, "DROP SCHEMA public"],
  [/\btruncate\s+(?:table\s+)?public\./i, "TRUNCATE public table"],
  [/\balter\s+table\s+public\.[\w]+\s+disable\s+row\s+level\s+security/i, "disabled RLS"],
  [/\bgrant\s+all\s+on\s+(?:all\s+tables|table\s+public\.)/i, "unrestricted table grant"],
  [/\bgrant\s+[^;]+\s+to\s+(?:anon|public)\s*;/i, "grant to anon/public"],
];
function withoutComments(sql) {
  // This conservative preflight strips SQL comments, not string literals. It is
  // intentionally NOT a full SQL parser and never claims a proof of safety.
  return sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}
export function inspectMigrations(directory) {
  const issues = [];
  let filenames;
  try { filenames = readdirSync(directory); }
  catch { return { ok: false, issues: ["migration directory unavailable"], migrations: [] }; }
  const unexpected = filenames.filter(name => name.endsWith(".sql") && !MIGRATIONS.includes(name));
  if (unexpected.length) issues.push("unreviewed SQL migrations: " + unexpected.sort().join(", "));
  const migrations = [];
  for (const name of MIGRATIONS) {
    if (!filenames.includes(name)) { issues.push("missing migration: " + name); continue; }
    let sql;
    try { sql = readFileSync(join(directory, name), "utf8"); }
    catch { issues.push("unreadable migration: " + name); continue; }
    if (sql.length < 100 || sql.length > 150000) issues.push("unexpected SQL size: " + name);
    const active = withoutComments(sql);
    // Catch a previously malformed single-dollar PL/pgSQL function delimiter.
    // This is a targeted syntax guard, not a general-purpose SQL parser.
    if (/\bas\s+\$(?!\$|[A-Za-z_][A-Za-z0-9_]*\$)/i.test(active) ||
        /(?:^|\n)\s*\$\s*;/m.test(active))
      issues.push(name + ": malformed function dollar-quote delimiter");
    for (const [pattern, label] of DANGEROUS) {
      if (pattern.test(active)) issues.push(name + ": potentially unsafe " + label);
    }
    if (!/\b(?:create|alter|drop|grant|revoke)\b/i.test(active))
      issues.push(name + ": no recognized DDL");
    migrations.push({ name, bytes: Buffer.byteLength(sql, "utf8") });
  }
  const workspace = readText(directory, MIGRATIONS[0]);
  if (workspace && !/alter\s+table\s+public\.ate_workspace_messages\s+enable\s+row\s+level\s+security/i.test(workspace))
    issues.push("workspace messages RLS enablement missing");
  if (workspace && !/alter\s+table\s+public\.ate_workspace_tasks\s+enable\s+row\s+level\s+security/i.test(workspace))
    issues.push("workspace tasks RLS enablement missing");
  const personal = readText(directory, MIGRATIONS[1]);
  if (personal && !/row\s+level\s+security/i.test(personal))
    issues.push("personal sync RLS declaration missing");
  const history = readText(directory, MIGRATIONS[4]);
  const checkpoint = readText(directory, MIGRATIONS[5]);
  if (history && !/cursor/i.test(history)) issues.push("history cursor protocol missing");
  if (checkpoint && !/checkpoint/i.test(checkpoint)) issues.push("workspace checkpoint protocol missing");
  const revoke = readText(directory, MIGRATIONS[6]);
  if (revoke && (
    !/ate_revoke_workspace_member\s*\(/i.test(revoke) ||
    !/role\s*=\s*'owner'/i.test(revoke) ||
    !/delete\s+from\s+public\.ate_workspace_invites/i.test(revoke) ||
    !/update\s+public\.ate_workspace_tasks\s+set\s+assigned_to\s*=\s*null/i.test(revoke)
  )) issues.push("workspace member revocation authorization, assignment or invite rotation missing");
  const review = readText(directory, MIGRATIONS[8]);
  if (review && (
    !/ate_workspace_task_reviews\s+enable\s+row\s+level\s+security/i.test(review) ||
    !/ate_workspace_task_review_events\s+enable\s+row\s+level\s+security/i.test(review) ||
    !/before\s+update\s+on\s+public\.ate_workspace_tasks/i.test(review) ||
    !/p_revision\s+is\s+distinct\s+from\s+v_revision/i.test(review)
  )) issues.push("workspace task review RLS, legacy completion guard or version check missing");
  const comments = readText(directory, MIGRATIONS[9]);
  if (comments && (
    !/ate_workspace_task_comments\s+enable\s+row\s+level\s+security/i.test(comments) ||
    !/foreign\s+key\s*\(task_id,workspace_id\)/i.test(comments) ||
    !/v_actor\s+uuid\s*:=\s*auth\.uid\(\)/i.test(comments)
  )) issues.push("task comment RLS, scope or server author check missing");
  const checklist = readText(directory, MIGRATIONS[10]);
  if (checklist && (
    !/ate_workspace_task_checklist\s+enable\s+row\s+level\s+security/i.test(checklist) ||
    !/revision\s*=\s*p_revision/i.test(checklist) ||
    !/state\s+in\s*\('submitted','approved'\)/i.test(checklist)
  )) issues.push("task checklist RLS, version or acceptance guard missing");
  const milestones = readText(directory, MIGRATIONS[11]);
  if (milestones && (
    !/ate_workspace_milestones\s+enable\s+row\s+level\s+security/i.test(milestones) ||
    !/role\s*=\s*'owner'/i.test(milestones) ||
    !/revision\s*=\s*p_revision/i.test(milestones)
  )) issues.push("team milestones RLS, owner or version check missing");
  const availability = readText(directory, MIGRATIONS[12]);
  if (availability && (
    !/ate_workspace_availability\s+enable\s+row\s+level\s+security/i.test(availability) ||
    !/after\s+delete\s+on\s+public\.ate_workspace_members/i.test(availability) ||
    !/withdrawn\s*=\s*true,starts_at\s*=\s*null,ends_at\s*=\s*null/i.test(availability)
  )) issues.push("team availability RLS, membership or withdrawal guard missing");
  const participants = readText(directory, MIGRATIONS[13]);
  if (participants && (
    !/ate_workspace_task_participants\s+enable\s+row\s+level\s+security/i.test(participants) ||
    !/foreign\s+key\s*\(workspace_id,user_id\)\s+references\s+public\.ate_workspace_members/i.test(participants) ||
    !/v_current\s+is\s+distinct\s+from\s+v_expected/i.test(participants)
  )) issues.push("task participants RLS, membership or concurrency guard missing");
  const knowledge = readText(directory, MIGRATIONS[14]);
  if (knowledge && (
    !/ate_workspace_knowledge_shares\s+enable\s+row\s+level\s+security/i.test(knowledge) ||
    !/revoke\s+all\s+on\s+public\.ate_workspace_knowledge_shares\s+from\s+public,anon,authenticated/i.test(knowledge) ||
    !/s\.audience=v_role/i.test(knowledge) ||
    !/withdrawn\s*=\s*true,title\s*=\s*null,excerpt\s*=\s*null/i.test(knowledge)
  )) issues.push("team knowledge table isolation, audience or withdrawal guard missing");
  const teamFiles = readText(directory, MIGRATIONS[15]);
  if (teamFiles && (
    !/ate_workspace_files\s+enable\s+row\s+level\s+security/i.test(teamFiles) ||
    !/revoke\s+all\s+on\s+public\.ate_workspace_files\s+from\s+public,anon,authenticated/i.test(teamFiles) ||
    !/v_digest<>p_digest/i.test(teamFiles) || !/withdrawn=true,folder=null,filename=null,content=null/i.test(teamFiles) ||
    !/workspace_id=p_workspace and user_id=v_actor/i.test(teamFiles)
  )) issues.push("team file RLS, group scope, integrity or withdrawal guard missing");
  const attachments = readText(directory, MIGRATIONS[16]);
  if (attachments && (
    !/ate_workspace_task_attachments\s+enable\s+row\s+level\s+security/i.test(attachments) ||
    !/foreign\s+key\s*\(file_id,workspace_id\)/i.test(attachments) ||
    !/foreign\s+key\s*\(task_id,workspace_id\)/i.test(attachments) ||
    !/audience='team' and not withdrawn/i.test(attachments) ||
    !/state in \('submitted','approved'\)/i.test(attachments) ||
    !/ate_workspace_file\(p_workspace,'download'/i.test(attachments)
  )) issues.push("task attachment workspace isolation, audience, review or download guard missing");
  const editableKnowledge = readText(directory, MIGRATIONS[17]);
  if (editableKnowledge && (
    !/audience_can_edit boolean not null default false/i.test(editableKnowledge) ||
    !/v_share\.revision is distinct from p_revision/i.test(editableKnowledge) ||
    !/p_action='set_access' and v_share\.author_id<>v_actor/i.test(editableKnowledge) ||
    !/public\.ate_workspace_knowledge_share\(p_workspace,'list'/i.test(editableKnowledge)
  )) issues.push("team knowledge edit default, author-only grant, revision or legacy reader guard missing");
  const collections = readText(directory, MIGRATIONS[18]);
  if (collections && (
    !/ate_workspace_knowledge_collections\s+enable\s+row\s+level\s+security/i.test(collections) ||
    !/after\s+delete\s+on\s+public\.ate_workspace_members/i.test(collections) ||
    !/withdrawn=true,title=null,entries=null/i.test(collections) ||
    !/c\.audience=v_role/i.test(collections)
  )) issues.push("knowledge collection isolation, audience or full withdrawal guard missing");
  const chatFiles = readText(directory, MIGRATIONS[19]);
  if (chatFiles && (
    !/ate_workspace_message_attachments\s+enable\s+row\s+level\s+security/i.test(chatFiles) ||
    !/foreign\s+key\s*\(message_id,workspace_id\)/i.test(chatFiles) ||
    !/foreign\s+key\s*\(file_id,workspace_id\)/i.test(chatFiles) ||
    !/v_message\.author_id<>v_actor/i.test(chatFiles) || !/audience='team' and not withdrawn/i.test(chatFiles)
  )) issues.push("chat attachment workspace constraints, author receipt or file visibility guard missing");
  return { ok: issues.length === 0, issues, migrations };
}
function readText(directory, name) {
  try { return readFileSync(join(directory, name), "utf8"); } catch { return null; }
}
export function validateDeploymentAcknowledgement(env) {
  // Manual operator checklist: never uses or reads passwords/API keys.
  if (env.STUDY_ANCHOR_TEST_PROJECT_CONFIRMED !== "ISOLATED_NON_PRODUCTION")
    return "isolated non-production Supabase project not acknowledged";
  if (env.STUDY_ANCHOR_MIGRATIONS_REVIEWED !== "YES")
    return "SQL migrations not yet independently reviewed";
  return null;
}
const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const directory = resolve(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations");
  const result = inspectMigrations(directory);
  for (const item of result.migrations) console.log("FOUND", item.name, item.bytes + " bytes");
  for (const issue of result.issues) console.error("BLOCKED", issue);
  if (!result.ok) process.exitCode = 1;
  else {
    console.log("PASS: local SQL preflight only; no database or RLS was tested.");
    const pending = validateDeploymentAcknowledgement(process.env);
    if (pending) console.log("LIVE DEPLOYMENT BLOCKED:", pending);
    else console.log("Manual isolated-project review acknowledged; deployment still requires a human.");
  }
}
