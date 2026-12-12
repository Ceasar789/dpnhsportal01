import createDOMPurify from 'dompurify';
import { accessSync, constants } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { PersistenceError, identity, requireThat } from '../../../shared/trustedPersistence/contracts.js';
import { validateLessonPlanTitle } from '../../../frontend/src/pages/dashboards/teacher/lessonPlanTitle.js';

const MAX_HTML_BYTES = 128 * 1024;
const importErrorCodes = new Set(['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ENOENT', 'EACCES',
  'ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_INVALID_PACKAGE_CONFIG', 'ERR_REQUIRE_ESM']);
const importErrorNames = new Set(['Error', 'TypeError', 'SyntaxError', 'ReferenceError', 'AggregateError']);
let purifierPromise;
let purifierOperation = 'jsdom_import';
const classes = new Set([
  'ilaw-lesson-plan', 'ilaw-letterhead', 'ilaw-school-name', 'ilaw-school-address',
  'ilaw-title', 'ilaw-info-table', 'ilaw-section', 'ilaw-I', 'ilaw-L', 'ilaw-A',
  'ilaw-W', 'ilaw-section-header', 'ilaw-section-intro', 'ilaw-field', 'ilaw-label',
  'ilaw-label-hint', 'ilaw-week-table', 'ilaw-signatures', 'ilaw-sig-row',
  'ilaw-sig-col', 'ilaw-sig-tag', 'ilaw-sig-name', 'ilaw-sig-position',
  'ilaw-sig-noted', 'ilaw-empty-placeholder',
]);
async function getPurifier(markStage) {
  markStage(purifierOperation);
  purifierPromise ??= import('jsdom-lesson-plan').then(({ JSDOM }) => {
    purifierOperation = 'purifier_init';
    markStage(purifierOperation);
    const purifier = createDOMPurify(new JSDOM('').window);
    purifier.addHook('uponSanitizeAttribute', (_node, data) => {
      if (data.attrName !== 'class') return;
      const safe = data.attrValue.split(' ').filter(name => classes.has(name));
      if (safe.length) data.attrValue = safe.join(' ');
      else data.keepAttr = false;
    });
    return purifier;
  });
  try { return await purifierPromise; } catch (error) {
    markStage(purifierOperation);
    throw error;
  }
}

export async function sanitizeAiLessonPlanHtml(html, markStage = () => {}) {
  const mark = stage => { try { markStage(stage); } catch { /* Diagnostics cannot change a save result. */ } };
  mark('html_input_limit');
  requireThat(typeof html === 'string' && Buffer.byteLength(html, 'utf8') <= MAX_HTML_BYTES, 'payload_too_large');
  const purifier = await getPurifier(mark);
  mark('sanitize_call');
  const safe = purifier.sanitize(html, {
    ALLOWED_TAGS: ['a', 'b', 'blockquote', 'br', 'col', 'colgroup', 'div', 'em', 'h1', 'h2',
      'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'li', 'ol', 'p', 'span', 'strong', 'sub', 'sup',
      'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul'],
    ALLOWED_ATTR: ['class', 'colspan', 'href', 'rowspan', 'title'],
    FORBID_TAGS: ['style'], FORBID_ATTR: ['style'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  }).trim();
  mark('html_output_validation');
  requireThat(safe && Buffer.byteLength(safe, 'utf8') <= MAX_HTML_BYTES, 'invalid_document');
  return safe;
}

export function describeJsdomImportFailure(error, {
  resolveJsdom = () => createRequire(import.meta.url).resolve('jsdom-lesson-plan'),
  checkStylesheet = file => accessSync(file, constants.R_OK),
} = {}) {
  const result = { errorCode: 'other', errorName: 'other', packageResolution: 'other', stylesheetAccess: 'other' };
  try {
    const code = error?.code;
    const name = error?.name;
    if (importErrorCodes.has(code)) result.errorCode = code;
    if (importErrorNames.has(name)) result.errorName = name;
  } catch { /* Unknown exception fields remain other. */ }
  let entry;
  try { entry = resolveJsdom(); result.packageResolution = 'found'; }
  catch (probeError) {
    try {
      if (probeError?.code === 'MODULE_NOT_FOUND' || probeError?.code === 'ERR_MODULE_NOT_FOUND')
        result.packageResolution = 'missing';
    } catch { /* Unknown resolution failures remain other. */ }
    return result;
  }
  if (typeof entry !== 'string' || basename(entry) !== 'api.js' || basename(dirname(entry)) !== 'lib')
    return result;
  try {
    checkStylesheet(join(dirname(entry), 'jsdom', 'browser', 'default-stylesheet.css'));
    result.stylesheetAccess = 'readable';
  } catch (probeError) {
    try { if (probeError?.code === 'ENOENT') result.stylesheetAccess = 'missing'; }
    catch { /* Unknown access failures remain other. */ }
  }
  return result;
}

const fail = code => ({ ok: false, code, durable: false });
const dbCodes = new Set(['not_authenticated', 'inactive_teacher', 'idempotency_conflict',
  'invalid_document', 'payload_too_large', 'assignment_denied', 'settings_unavailable', 'not_found']);
const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function createAiLessonPlanSave({ invokeRpc, diagnose = () => {} } = {}) {
  const report = (...args) => { try { diagnose(...args); } catch { /* Diagnostics cannot change a save result. */ } };
  return {
    async availability(credential) {
      if (!invokeRpc) return fail('integration_blocked');
      try {
        requireThat(typeof credential === 'string' && credential, 'not_authenticated');
        const { data, error } = await invokeRpc('eduscribe_ai_save_assignments_v1', {}, credential);
        if (error) return fail(dbCodes.has(error.message) ? error.message : 'persistence_failed');
        requireThat(data?.ok === true && data.version === 2, 'persistence_failed');
        return { ok: true };
      } catch (error) {
        return fail(error instanceof PersistenceError ? error.code : 'persistence_failed');
      }
    },
    async save(credential, raw, ownerId) {
      if (!invokeRpc) {
        report('transport_config', 'blocked');
        return fail('integration_blocked');
      }
      let stage = 'input_validation';
      try {
        requireThat(typeof credential === 'string' && credential, 'not_authenticated');
        requireThat(raw && typeof raw === 'object' && !Array.isArray(raw), 'invalid_document');
        const { requestId, title, html, subjectId, gradeLevel } = raw;
        requireThat(identity(requestId), 'invalid_document');
        const hasAssignment = subjectId !== undefined || gradeLevel !== undefined;
        requireThat(!hasAssignment || (uuid(subjectId) && typeof gradeLevel === 'string' &&
          gradeLevel.length > 0 && gradeLevel.length <= 50 && gradeLevel.trim() === gradeLevel),
        'invalid_document');
        stage = 'title_validation';
        const checked = validateLessonPlanTitle(title);
        requireThat(typeof title === 'string' && !checked.error, 'invalid_document');
        stage = 'html_sanitization';
        const safeHtml = await sanitizeAiLessonPlanHtml(html, operation => { stage = operation; });
        stage = 'rpc_request';
        report('rpc_request', 'attempted');
        const rpcName = hasAssignment
          ? 'eduscribe_ai_html_save_with_assignment_v1' : 'eduscribe_ai_html_save_v1';
        const rpcArgs = { p_request_id: requestId, p_title: checked.title, p_html: safeHtml,
          ...(hasAssignment ? { p_subject_id: subjectId, p_grade_level: gradeLevel } : {}) };
        const { data, error } = await invokeRpc(rpcName, rpcArgs, credential);
        if (error) {
          report('rpc_rejection', dbCodes.has(error.message) ? error.message : 'unexpected', error.code);
          return fail(dbCodes.has(error.message) ? error.message : 'persistence_failed');
        }
        stage = 'receipt_validation';
        const validReceipt = data?.ok === true && data.durable === true && uuid(data.record?.id) &&
          data.record.teacher_id === ownerId &&
          (data.record.subject_id === null || uuid(data.record.subject_id)) &&
          (data.record.subject === null || typeof data.record.subject === 'string') &&
          (data.record.grade_level === null || typeof data.record.grade_level === 'string') &&
          (data.record.academic_year === null || /^\d{4}-\d{4}$/.test(data.record.academic_year)) &&
          data.record.ai_generated === true && data.record.status === 'draft' &&
          data.record.title === checked.title && data.record.objectives === safeHtml &&
          (!hasAssignment || (data.record.subject_id === subjectId &&
            data.record.grade_level === gradeLevel)) &&
          data.record.file_url === null && data.record.file_name === null && data.record.file_path === null;
        if (!validReceipt) report('receipt_validation', 'invalid');
        requireThat(validReceipt, 'persistence_failed');
        return data;
      } catch (error) {
        if (stage === 'jsdom_import') report(stage,
          error instanceof PersistenceError ? error.code : 'unexpected', undefined,
          describeJsdomImportFailure(error));
        if (stage === 'input_validation' || stage === 'title_validation' || stage === 'html_sanitization' ||
            stage === 'html_input_limit' || stage === 'purifier_init' ||
            stage === 'sanitize_call' || stage === 'html_output_validation') report(stage,
          error instanceof PersistenceError ? error.code : 'unexpected');
        if (stage === 'rpc_request') report('rpc_request', 'exception');
        if (stage === 'receipt_validation' && !(error instanceof PersistenceError))
          report('receipt_validation', 'exception');
        return fail(error instanceof PersistenceError ? error.code : 'persistence_failed');
      }
    },
  };
}
