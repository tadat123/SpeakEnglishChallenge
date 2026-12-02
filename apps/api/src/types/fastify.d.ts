import '@fastify/jwt';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: {
      sub: string;
      employeeId: string;
      role: 'USER' | 'ADMIN';
      typ?: string;
      dayNumber?: number;
      answers?: Record<string, string>;
      timeSpentMs?: number;
      startedAt?: number;
    };
    user: {
      sub: string;
      employeeId: string;
      role: 'USER' | 'ADMIN';
      typ?: string;
      dayNumber?: number;
      answers?: Record<string, string>;
      timeSpentMs?: number;
      startedAt?: number;
    };
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}
