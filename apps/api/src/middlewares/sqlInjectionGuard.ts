import type { FastifyRequest, FastifyReply } from 'fastify';
import { ipThreatManager, resolveClientIp } from './ddosProtection.js';

const SQLI_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  {
    name: 'UNION_SELECT',
    regex: /\bUNION\b(?:\s+ALL)?\s+\bSELECT\b/i,
  },
  {
    name: 'DANGEROUS_COMMANDS',
    regex: /\b(?:DROP|TRUNCATE|ALTER)\s+(?:TABLE|DATABASE|VIEW|INDEX|PROCEDURE|SCHEMA)\b/i,
  },
  {
    name: 'STACKED_QUERIES',
    regex: /;\s*(?:DROP|DELETE|UPDATE|INSERT|SELECT|EXEC|SHUTDOWN)\b/i,
  },
  {
    name: 'SYSTEM_PROCEDURES',
    regex: /\b(?:xp_cmdshell|sp_executesql|sp_makewebtask|sp_send_dbmail)\b/i,
  },
  {
    name: 'TAUTOLOGY_OR_AND',
    regex: /(?:'|"|`|\b\d+\b)\s*(?:OR|AND)\s*['"`]?\w+['"`]?\s*=\s*['"`]?\w+['"`]?/i,
  },
  {
    name: 'OR_1_EQUALS_1',
    regex: /\b(?:OR|AND)\b\s+(?:1\s*=\s*1|0\s*=\s*0|true\s*=\s*true|'1'\s*=\s*'1')/i,
  },
  {
    name: 'COMMENT_BYPASS',
    regex: /(?:'|"|`)\s*(?:--|#|\/\*)/,
  },
  {
    name: 'TIME_BASED_BLIND',
    regex: /\b(?:WAITFOR\s+DELAY|PG_SLEEP|BENCHMARK|SLEEP|DBMS_PIPE\.RECEIVE_MESSAGE)\s*\(/i,
  },
  {
    name: 'SCHEMA_ENUMERATION',
    regex: /\b(?:INFORMATION_SCHEMA|SYS\.TABLES|PG_CATALOG|SYSOBJECTS|ALL_TABLES|SYS\.DATABASES)\b/i,
  },
  {
    name: 'OUTFILE_OR_DUMPFILE',
    regex: /\b(?:INTO\s+(?:OUTFILE|DUMPFILE)|LOAD_FILE)\b/i,
  },
  {
    name: 'ERROR_BASED_FUNCS',
    regex: /\b(?:EXTRACTVALUE|UPDATEXML)\s*\(/i,
  },
  {
    name: 'HEX_OR_CHAR_CAST',
    regex: /\b(?:UNHEX|CHAR|CONCAT_WS)\s*\(/i,
  },
];

// Exempt rich-text / quiz content body endpoints from heuristic SQL keyword checks (Prisma parameterizes all SQL)
const BODY_SCAN_EXEMPT_PREFIXES = [
  '/api/admin/challenges',
  '/api/admin/events',
  '/api/admin/notifications',
  '/api/challenges/',
];

function checkSqlInjectionPattern(
  val: string
): { detected: boolean; pattern?: string; snippet?: string } {
  if (!val || typeof val !== 'string' || val.length < 4) {
    return { detected: false };
  }

  if (
    val.startsWith('data:') ||
    (val.length > 4096 && /^[A-Za-z0-9+/=\r\n]+$/.test(val.slice(0, 512)))
  ) {
    return { detected: false };
  }

  let decoded = val;
  try {
    decoded = decodeURIComponent(val);
  } catch {
    // keep raw string
  }

  for (const { name, regex } of SQLI_PATTERNS) {
    if (regex.test(decoded)) {
      return {
        detected: true,
        pattern: name,
        snippet: val.length > 80 ? val.substring(0, 80) + '...' : val,
      };
    }
  }

  return { detected: false };
}

function deepScanForSqlInjection(
  obj: unknown,
  currentDepth = 0
): { detected: boolean; pattern?: string; path?: string; snippet?: string } {
  if (currentDepth > 10 || !obj) return { detected: false };

  if (typeof obj === 'string') {
    const res = checkSqlInjectionPattern(obj);
    if (res.detected) {
      return { detected: true, pattern: res.pattern, snippet: res.snippet };
    }
  } else if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const res = deepScanForSqlInjection(obj[i], currentDepth + 1);
      if (res.detected) {
        return { ...res, path: `[${i}]` + (res.path ? `.${res.path}` : '') };
      }
    }
  } else if (typeof obj === 'object') {
    const record = obj as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key === 'base64Data') continue;
      const keyCheck = checkSqlInjectionPattern(key);
      if (keyCheck.detected) {
        return { detected: true, pattern: keyCheck.pattern, path: key, snippet: key };
      }
      const res = deepScanForSqlInjection(record[key], currentDepth + 1);
      if (res.detected) {
        return { ...res, path: key + (res.path ? `.${res.path}` : '') };
      }
    }
  }

  return { detected: false };
}

export async function sqlInjectionGuard(request: FastifyRequest, reply: FastifyReply) {
  const ip = resolveClientIp(request);

  const urlCheck = checkSqlInjectionPattern(request.url);
  if (urlCheck.detected) {
    return handleSqlViolation(ip, request, reply, 'URL', urlCheck);
  }

  if (request.query) {
    const queryCheck = deepScanForSqlInjection(request.query);
    if (queryCheck.detected) {
      return handleSqlViolation(ip, request, reply, 'QUERY', queryCheck);
    }
  }

  if (request.params) {
    const paramsCheck = deepScanForSqlInjection(request.params);
    if (paramsCheck.detected) {
      return handleSqlViolation(ip, request, reply, 'PARAMS', paramsCheck);
    }
  }

  const skipBodyScan = BODY_SCAN_EXEMPT_PREFIXES.some((prefix) =>
    request.url.startsWith(prefix)
  );
  if (request.body && !skipBodyScan) {
    const bodyCheck = deepScanForSqlInjection(request.body);
    if (bodyCheck.detected) {
      return handleSqlViolation(ip, request, reply, 'BODY', bodyCheck);
    }
  }
}

function handleSqlViolation(
  ip: string,
  request: FastifyRequest,
  reply: FastifyReply,
  location: string,
  details: { pattern?: string; path?: string; snippet?: string }
) {
  ipThreatManager.recordStrike(ip, 3, `SQL_INJECTION_${details.pattern || 'UNKNOWN'}`);

  request.log.warn(
    {
      event: 'SQL_INJECTION_BLOCKED',
      ip,
      method: request.method,
      url: request.url,
      location,
      pattern: details.pattern,
      path: details.path,
      snippet: details.snippet,
    },
    `[WAF SQLi] Đã chặn tấn công SQL Injection từ IP ${ip} (${details.pattern})`
  );

  return reply.status(403).send({
    statusCode: 403,
    error: 'SECURITY_VIOLATION',
    code: 'SQL_INJECTION_DETECTED',
    message:
      'Yêu cầu bị từ chối do vi phạm quy tắc an toàn bảo mật (Phát hiện mẫu SQL Injection nguy hiểm).',
    timestamp: new Date().toISOString(),
  });
}
