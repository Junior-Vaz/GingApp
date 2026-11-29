// Capturado do backend REAL (e2e do chat, CHAT_CAPTURE_DIR, 29/11, captura refeita apos a revisao de seguranca): um arquivo por endpoint em D:	mpchat-capture, formato {request, status, headers, body}.
// Copiado byte a byte dos arquivos *.json (so reformatado, sem editar valores); nao editar a mao. Refazer a captura se o contrato mudar.

/** JSON puro (sem any): a verdade bruta, como o servidor mandou. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Uma resposta capturada: pedido, status HTTP, cabecalhos relevantes e corpo (null em 304). */
export interface RealCapture {
  request: string;
  status: number;
  headers: { [key: string]: string };
  body: Json;
}

export const REAL_ERROR_BLOCKED_WORD: RealCapture = {
  "request": "POST /api/chat/messages (palavra bloqueada)",
  "status": 400,
  "headers": {},
  "body": {
    "statusCode": 400,
    "error": "Bad Request",
    "code": "CHAT_BLOCKED_WORD",
    "message": "Esta mensagem tem uma palavra que não é permitida neste grupo."
  }
};

export const REAL_ERROR_CONTACT_INFO: RealCapture = {
  "request": "POST /api/chat/messages (contato)",
  "status": 400,
  "headers": {},
  "body": {
    "statusCode": 400,
    "error": "Bad Request",
    "code": "CHAT_CONTACT_INFO",
    "message": "Por segurança, não envie telefone, e-mail ou links."
  }
};

export const REAL_ERROR_DISABLED: RealCapture = {
  "request": "GET messages (chat desligado)",
  "status": 403,
  "headers": {},
  "body": {
    "statusCode": 403,
    "error": "Forbidden",
    "code": "CHAT_DISABLED",
    "message": "O chat do grupo está desligado."
  }
};

export const REAL_ERROR_DUPLICATE: RealCapture = {
  "request": "POST /api/chat/messages (duplicada)",
  "status": 429,
  "headers": {},
  "body": {
    "statusCode": 429,
    "error": "Too Many Requests",
    "code": "CHAT_DUPLICATE",
    "message": "Você já enviou esta mensagem agora há pouco.",
    "retryAfterMs": 9983
  }
};

export const REAL_ERROR_FORBIDDEN: RealCapture = {
  "request": "PUT /api/chat/settings (professor)",
  "status": 403,
  "headers": {},
  "body": {
    "message": "Apenas o Mestre do grupo pode executar esta operação.",
    "error": "Forbidden",
    "statusCode": 403,
    "code": "CHAT_FORBIDDEN"
  }
};

export const REAL_ERROR_MODERATION_NOT_ALLOWED: RealCapture = {
  "request": "DELETE /api/chat/messages/:id (professor tentando ocultar o mestre)",
  "status": 403,
  "headers": {},
  "body": {
    "statusCode": 403,
    "error": "Forbidden",
    "code": "CHAT_MODERATION_NOT_ALLOWED",
    "message": "Você não pode ocultar mensagens deste participante."
  }
};

export const REAL_ERROR_MUTED: RealCapture = {
  "request": "POST /api/chat/messages (silenciado)",
  "status": 403,
  "headers": {},
  "body": {
    "statusCode": 403,
    "error": "Forbidden",
    "code": "CHAT_MUTED",
    "message": "Você está sem poder escrever no chat.",
    "until": "2026-11-29T05:55:07.921Z"
  }
};

export const REAL_ERROR_READ_ONLY: RealCapture = {
  "request": "POST /api/chat/messages (responsavel)",
  "status": 403,
  "headers": {},
  "body": {
    "statusCode": 403,
    "error": "Forbidden",
    "code": "CHAT_READ_ONLY",
    "message": "Você acompanha este chat como responsável e não pode enviar mensagens."
  }
};

export const REAL_ERROR_SLOW_MODE: RealCapture = {
  "request": "POST /api/chat/messages (slow mode)",
  "status": 429,
  "headers": {},
  "body": {
    "statusCode": 429,
    "error": "Too Many Requests",
    "code": "CHAT_SLOW_MODE",
    "message": "Calma! Espere um instante para enviar outra mensagem.",
    "retryAfterMs": 2981
  }
};

export const REAL_ERROR_STICKER_LIMIT: RealCapture = {
  "request": "POST /api/chat/stickers (40 ativas)",
  "status": 409,
  "headers": {},
  "body": {
    "statusCode": 409,
    "error": "Conflict",
    "code": "CHAT_STICKER_LIMIT",
    "message": "O grupo já tem 40 figurinhas ativas. Desative ou exclua uma para enviar outra."
  }
};

export const REAL_ERROR_TOO_MANY_REQUESTS: RealCapture = {
  "request": "GET /api/chat/messages (limite por usuario)",
  "status": 429,
  "headers": {},
  "body": {
    "statusCode": 429,
    "message": "Muitas tentativas. Aguarde um minuto.",
    "error": "Too Many Requests",
    "code": "CHAT_TOO_MANY_REQUESTS"
  }
};

export const REAL_MESSAGE_DELETED: RealCapture = {
  "request": "GET /api/chat/messages (mensagem apagada pelo autor)",
  "status": 200,
  "headers": {},
  "body": {
    "id": 25623,
    "type": "TEXT",
    "status": "DELETED",
    "body": null,
    "sticker": null,
    "author": {
      "userId": 45180,
      "name": "Beto",
      "photo": null,
      "roleLabel": null
    },
    "mine": false,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:30.650Z",
    "clientMsgId": null
  }
};

export const REAL_MESSAGE_HIDDEN: RealCapture = {
  "request": "GET /api/chat/messages (mensagem oculta por moderador)",
  "status": 200,
  "headers": {},
  "body": {
    "id": 25138,
    "type": "TEXT",
    "status": "HIDDEN",
    "body": null,
    "sticker": null,
    "author": {
      "userId": 45166,
      "name": "Aninha",
      "photo": null,
      "roleLabel": null
    },
    "mine": false,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:05.191Z",
    "clientMsgId": null
  }
};

export const REAL_MESSAGE_RESTORED: RealCapture = {
  "request": "POST /api/chat/messages/:id/restore",
  "status": 200,
  "headers": {},
  "body": {
    "id": 25146,
    "type": "TEXT",
    "status": "PUBLISHED",
    "body": "SEGREDOCHAT rcl",
    "sticker": null,
    "author": {
      "userId": 45166,
      "name": "Aninha",
      "photo": null,
      "roleLabel": "Aluno"
    },
    "mine": false,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:05.898Z",
    "clientMsgId": null
  }
};

export const REAL_MESSAGE_STICKER_REMOVED: RealCapture = {
  "request": "GET /api/chat/messages (figurinha do grupo que nao existe mais)",
  "status": 200,
  "headers": {},
  "body": {
    "id": 25401,
    "type": "STICKER",
    "status": "PUBLISHED",
    "body": null,
    "sticker": {
      "ref": "custom:444",
      "kind": "custom",
      "url": null,
      "label": null
    },
    "author": {
      "userId": 45168,
      "name": "Caio",
      "photo": null,
      "roleLabel": "Aluno"
    },
    "mine": false,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:13.284Z",
    "clientMsgId": null
  }
};

export const REAL_MESSAGES_304: RealCapture = {
  "request": "GET /api/chat/messages (If-None-Match igual)",
  "status": 304,
  "headers": {
    "cache-control": "private, no-cache",
    "vary": "Authorization",
    "etag": "W/\"1795929930166-25622\""
  },
  "body": null
};

export const REAL_MESSAGES_BEFORE: RealCapture = {
  "request": "GET /api/chat/messages?before=<id>&limit=40",
  "status": 200,
  "headers": {
    "cache-control": "private, no-cache",
    "vary": "Authorization"
  },
  "body": {
    "items": [
      {
        "id": 25533,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 35",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.970Z",
        "clientMsgId": null
      },
      {
        "id": 25534,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 36",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.974Z",
        "clientMsgId": null
      },
      {
        "id": 25535,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 37",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.978Z",
        "clientMsgId": null
      },
      {
        "id": 25536,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 38",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.981Z",
        "clientMsgId": null
      },
      {
        "id": 25537,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 39",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.985Z",
        "clientMsgId": null
      },
      {
        "id": 25538,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 40",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.988Z",
        "clientMsgId": null
      },
      {
        "id": 25539,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 41",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.992Z",
        "clientMsgId": null
      },
      {
        "id": 25540,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 42",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.995Z",
        "clientMsgId": null
      },
      {
        "id": 25541,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 43",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:29.999Z",
        "clientMsgId": null
      },
      {
        "id": 25542,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 44",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.003Z",
        "clientMsgId": null
      },
      {
        "id": 25543,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 45",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.007Z",
        "clientMsgId": null
      },
      {
        "id": 25544,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 46",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.010Z",
        "clientMsgId": null
      },
      {
        "id": 25545,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 47",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.014Z",
        "clientMsgId": null
      },
      {
        "id": 25546,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 48",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.018Z",
        "clientMsgId": null
      },
      {
        "id": 25547,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 49",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.022Z",
        "clientMsgId": null
      },
      {
        "id": 25548,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 50",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.026Z",
        "clientMsgId": null
      },
      {
        "id": 25549,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 51",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.031Z",
        "clientMsgId": null
      },
      {
        "id": 25550,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 52",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.035Z",
        "clientMsgId": null
      },
      {
        "id": 25551,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 53",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.039Z",
        "clientMsgId": null
      },
      {
        "id": 25552,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 54",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.042Z",
        "clientMsgId": null
      },
      {
        "id": 25553,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 55",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.045Z",
        "clientMsgId": null
      },
      {
        "id": 25554,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 56",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.049Z",
        "clientMsgId": null
      },
      {
        "id": 25555,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 57",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.052Z",
        "clientMsgId": null
      },
      {
        "id": 25556,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 58",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.056Z",
        "clientMsgId": null
      },
      {
        "id": 25557,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 59",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.059Z",
        "clientMsgId": null
      },
      {
        "id": 25558,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 60",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.062Z",
        "clientMsgId": null
      },
      {
        "id": 25559,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 61",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.066Z",
        "clientMsgId": null
      },
      {
        "id": 25560,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 62",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.069Z",
        "clientMsgId": null
      },
      {
        "id": 25561,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 63",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.073Z",
        "clientMsgId": null
      },
      {
        "id": 25562,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 64",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.076Z",
        "clientMsgId": null
      },
      {
        "id": 25563,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 65",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.079Z",
        "clientMsgId": null
      },
      {
        "id": 25564,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 66",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.083Z",
        "clientMsgId": null
      },
      {
        "id": 25565,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 67",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.086Z",
        "clientMsgId": null
      },
      {
        "id": 25566,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 68",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.090Z",
        "clientMsgId": null
      },
      {
        "id": 25567,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 69",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.093Z",
        "clientMsgId": null
      },
      {
        "id": 25568,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 70",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.097Z",
        "clientMsgId": null
      },
      {
        "id": 25569,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 71",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.100Z",
        "clientMsgId": null
      },
      {
        "id": 25570,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 72",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.104Z",
        "clientMsgId": null
      },
      {
        "id": 25571,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 73",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.107Z",
        "clientMsgId": null
      },
      {
        "id": 25572,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 74",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.110Z",
        "clientMsgId": null
      }
    ],
    "nextCursor": 25533
  }
};

export const REAL_MESSAGES_LIVE: RealCapture = {
  "request": "GET /api/chat/messages",
  "status": 200,
  "headers": {
    "cache-control": "private, no-cache",
    "vary": "Authorization",
    "etag": "W/\"1795929930166-25622\""
  },
  "body": {
    "items": [
      {
        "id": 25573,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 75",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.114Z",
        "clientMsgId": null
      },
      {
        "id": 25574,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 76",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.117Z",
        "clientMsgId": null
      },
      {
        "id": 25575,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 77",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.121Z",
        "clientMsgId": null
      },
      {
        "id": 25576,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 78",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.125Z",
        "clientMsgId": null
      },
      {
        "id": 25577,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 79",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.128Z",
        "clientMsgId": null
      },
      {
        "id": 25578,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 80",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.131Z",
        "clientMsgId": null
      },
      {
        "id": 25579,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 81",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.135Z",
        "clientMsgId": null
      },
      {
        "id": 25580,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 82",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.138Z",
        "clientMsgId": null
      },
      {
        "id": 25581,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 83",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.142Z",
        "clientMsgId": null
      },
      {
        "id": 25582,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 84",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.145Z",
        "clientMsgId": null
      },
      {
        "id": 25583,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 85",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.148Z",
        "clientMsgId": null
      },
      {
        "id": 25584,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 86",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.152Z",
        "clientMsgId": null
      },
      {
        "id": 25585,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 87",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.155Z",
        "clientMsgId": null
      },
      {
        "id": 25586,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 88",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.159Z",
        "clientMsgId": null
      },
      {
        "id": 25587,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 89",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.162Z",
        "clientMsgId": null
      },
      {
        "id": 25588,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 90",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.165Z",
        "clientMsgId": null
      },
      {
        "id": 25589,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 91",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.169Z",
        "clientMsgId": null
      },
      {
        "id": 25590,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 92",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.172Z",
        "clientMsgId": null
      },
      {
        "id": 25591,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 93",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.176Z",
        "clientMsgId": null
      },
      {
        "id": 25592,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 94",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.179Z",
        "clientMsgId": null
      },
      {
        "id": 25593,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 95",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.182Z",
        "clientMsgId": null
      },
      {
        "id": 25594,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 96",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.186Z",
        "clientMsgId": null
      },
      {
        "id": 25595,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 97",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.189Z",
        "clientMsgId": null
      },
      {
        "id": 25596,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 98",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.192Z",
        "clientMsgId": null
      },
      {
        "id": 25597,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 99",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.196Z",
        "clientMsgId": null
      },
      {
        "id": 25598,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 100",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.200Z",
        "clientMsgId": null
      },
      {
        "id": 25599,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 101",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.203Z",
        "clientMsgId": null
      },
      {
        "id": 25600,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 102",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.207Z",
        "clientMsgId": null
      },
      {
        "id": 25601,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 103",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.210Z",
        "clientMsgId": null
      },
      {
        "id": 25602,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 104",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.214Z",
        "clientMsgId": null
      },
      {
        "id": 25603,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 105",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.217Z",
        "clientMsgId": null
      },
      {
        "id": 25604,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 106",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.221Z",
        "clientMsgId": null
      },
      {
        "id": 25605,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 107",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.225Z",
        "clientMsgId": null
      },
      {
        "id": 25606,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 108",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.228Z",
        "clientMsgId": null
      },
      {
        "id": 25607,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 109",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.232Z",
        "clientMsgId": null
      },
      {
        "id": 25608,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 110",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.235Z",
        "clientMsgId": null
      },
      {
        "id": 25609,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 111",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.239Z",
        "clientMsgId": null
      },
      {
        "id": 25610,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 112",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.243Z",
        "clientMsgId": null
      },
      {
        "id": 25611,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 113",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.246Z",
        "clientMsgId": null
      },
      {
        "id": 25612,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 114",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.249Z",
        "clientMsgId": null
      },
      {
        "id": 25613,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 115",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.255Z",
        "clientMsgId": null
      },
      {
        "id": 25614,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 116",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.258Z",
        "clientMsgId": null
      },
      {
        "id": 25615,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 117",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.262Z",
        "clientMsgId": null
      },
      {
        "id": 25616,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 118",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.265Z",
        "clientMsgId": null
      },
      {
        "id": 25617,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 119",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.269Z",
        "clientMsgId": null
      },
      {
        "id": 25618,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 120",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.273Z",
        "clientMsgId": null
      },
      {
        "id": 25619,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 121",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.277Z",
        "clientMsgId": null
      },
      {
        "id": 25620,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 122",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.281Z",
        "clientMsgId": null
      },
      {
        "id": 25621,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 123",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.285Z",
        "clientMsgId": null
      },
      {
        "id": 25622,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "enchimento 124",
        "sticker": null,
        "author": {
          "userId": 45181,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:30.288Z",
        "clientMsgId": null
      }
    ],
    "nextCursor": 25573
  }
};

export const REAL_MODERATION_MESSAGES_DELETED_BY_AUTHOR: RealCapture = {
  "request": "GET /api/chat/moderation/messages (apagadas pelo autor)",
  "status": 200,
  "headers": {},
  "body": {
    "items": [
      {
        "id": 25639,
        "type": "TEXT",
        "status": "DELETED",
        "body": null,
        "sticker": null,
        "author": {
          "userId": 45179,
          "name": "Aninha",
          "photo": null,
          "roleLabel": null
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:33.482Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": false,
        "canRestore": false,
        "deletedByAuthor": true,
        "evidence": {
          "type": "TEXT",
          "body": "evidenciasecreta rgp"
        }
      },
      {
        "id": 25640,
        "type": "STICKER",
        "status": "DELETED",
        "body": null,
        "sticker": null,
        "author": {
          "userId": 45180,
          "name": "Beto",
          "photo": null,
          "roleLabel": null
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:33.503Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": false,
        "canRestore": false,
        "deletedByAuthor": true,
        "evidence": {
          "type": "STICKER",
          "stickerRef": "builtin:uau"
        }
      }
    ],
    "nextCursor": null
  }
};

export const REAL_MODERATION_MESSAGES: RealCapture = {
  "request": "GET /api/chat/moderation/messages (primeiros 8 itens)",
  "status": 200,
  "headers": {},
  "body": {
    "items": [
      {
        "id": 25392,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 214",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.756Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      },
      {
        "id": 25391,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 213",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.753Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      },
      {
        "id": 25390,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 212",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.749Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      },
      {
        "id": 25389,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 211",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.746Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      },
      {
        "id": 25388,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 210",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.742Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      },
      {
        "id": 25387,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 209",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.739Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      },
      {
        "id": 25386,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 208",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.736Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      },
      {
        "id": 25385,
        "type": "TEXT",
        "status": "PUBLISHED",
        "body": "historico 207",
        "sticker": null,
        "author": {
          "userId": 45168,
          "name": "Caio",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "mine": false,
        "reactions": [],
        "createdAt": "2026-11-29T05:25:10.732Z",
        "clientMsgId": null,
        "hiddenBy": null,
        "canHide": true,
        "canRestore": false,
        "deletedByAuthor": false,
        "evidence": null
      }
    ],
    "nextCursor": "25293"
  }
};

export const REAL_MODERATION_REPORTS_DELETED_BY_AUTHOR: RealCapture = {
  "request": "GET /api/chat/moderation/reports (mensagem apagada pelo autor)",
  "status": 200,
  "headers": {},
  "body": {
    "items": [
      {
        "id": 378,
        "messageId": 25640,
        "reason": "SPAM",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "STICKER",
          "stickerRef": "builtin:uau"
        },
        "author": {
          "userId": 45180,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "DELETED",
        "deletedByAuthor": true,
        "evidence": {
          "type": "STICKER",
          "stickerRef": "builtin:uau"
        },
        "reportedAt": "2026-11-29T05:25:33.962Z"
      },
      {
        "id": 377,
        "messageId": 25639,
        "reason": "OFENSIVO",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "TEXT",
          "body": "evidenciasecreta rgp"
        },
        "author": {
          "userId": 45179,
          "name": "Aninha",
          "photo": "/api/uploads/00000000-0000-4000-8000-000000000001.webp",
          "roleLabel": "Aluno"
        },
        "messageStatus": "DELETED",
        "deletedByAuthor": true,
        "evidence": {
          "type": "TEXT",
          "body": "evidenciasecreta rgp"
        },
        "reportedAt": "2026-11-29T05:25:33.935Z"
      }
    ],
    "nextCursor": null
  }
};

export const REAL_MODERATION_REPORTS: RealCapture = {
  "request": "GET /api/chat/moderation/reports",
  "status": 200,
  "headers": {},
  "body": {
    "items": [
      {
        "id": 341,
        "messageId": 25158,
        "reason": "CONTATO",
        "note": "pediu telefone SEGREDOCHAT",
        "status": "OPEN",
        "count": 3,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT conteudo a ser denunciado rdx"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "HIDDEN",
        "deletedByAuthor": false,
        "evidence": null,
        "reportedAt": "2026-11-29T05:25:06.865Z"
      },
      {
        "id": 338,
        "messageId": 25149,
        "reason": "SPAM",
        "note": null,
        "status": "OPEN",
        "count": 2,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT mensagem denunciada rco"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "PUBLISHED",
        "deletedByAuthor": false,
        "evidence": null,
        "reportedAt": "2026-11-29T05:25:06.760Z"
      },
      {
        "id": 337,
        "messageId": 25157,
        "reason": "OFENSIVO",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT rdw"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "DELETED",
        "deletedByAuthor": true,
        "evidence": {
          "type": "TEXT",
          "body": "SEGREDOCHAT rdw"
        },
        "reportedAt": "2026-11-29T05:25:06.731Z"
      },
      {
        "id": 336,
        "messageId": 25154,
        "reason": "OUTRO",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT rdt"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "PUBLISHED",
        "deletedByAuthor": false,
        "evidence": null,
        "reportedAt": "2026-11-29T05:25:06.541Z"
      },
      {
        "id": 335,
        "messageId": 25153,
        "reason": "CONTATO",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT rds"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "PUBLISHED",
        "deletedByAuthor": false,
        "evidence": null,
        "reportedAt": "2026-11-29T05:25:06.489Z"
      },
      {
        "id": 334,
        "messageId": 25152,
        "reason": "SPAM",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT rdr"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "PUBLISHED",
        "deletedByAuthor": false,
        "evidence": null,
        "reportedAt": "2026-11-29T05:25:06.444Z"
      },
      {
        "id": 333,
        "messageId": 25151,
        "reason": "IMPROPRIO",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT rdq"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "PUBLISHED",
        "deletedByAuthor": false,
        "evidence": null,
        "reportedAt": "2026-11-29T05:25:06.403Z"
      },
      {
        "id": 332,
        "messageId": 25150,
        "reason": "OFENSIVO",
        "note": null,
        "status": "OPEN",
        "count": 1,
        "snapshot": {
          "type": "TEXT",
          "body": "SEGREDOCHAT rcp"
        },
        "author": {
          "userId": 45167,
          "name": "Beto",
          "photo": null,
          "roleLabel": "Aluno"
        },
        "messageStatus": "PUBLISHED",
        "deletedByAuthor": false,
        "evidence": null,
        "reportedAt": "2026-11-29T05:25:06.360Z"
      }
    ],
    "nextCursor": null
  }
};

export const REAL_MUTE_CREATE: RealCapture = {
  "request": "POST /api/chat/mutes",
  "status": 200,
  "headers": {},
  "body": {
    "userId": 45166,
    "name": "Aninha",
    "photo": null,
    "until": "2026-11-29T05:55:07.921Z",
    "reason": "motivo SEGREDOCHAT",
    "mutedBy": {
      "name": "Prof1"
    },
    "createdAt": "2026-11-29T05:25:07.921Z"
  }
};

export const REAL_MUTES: RealCapture = {
  "request": "GET /api/chat/mutes",
  "status": 200,
  "headers": {},
  "body": [
    {
      "userId": 45166,
      "name": "Aninha",
      "photo": null,
      "until": "2026-11-29T05:55:07.921Z",
      "reason": "motivo SEGREDOCHAT",
      "mutedBy": {
        "name": "Prof1"
      },
      "createdAt": "2026-11-29T05:25:07.921Z"
    }
  ]
};

export const REAL_POST_STICKER_BUILTIN: RealCapture = {
  "request": "POST /api/chat/messages {type:STICKER, sticker:builtin:berimbau}",
  "status": 201,
  "headers": {},
  "body": {
    "id": 25440,
    "type": "STICKER",
    "status": "PUBLISHED",
    "body": null,
    "sticker": {
      "ref": "builtin:berimbau",
      "kind": "builtin",
      "key": "berimbau"
    },
    "author": {
      "userId": 45179,
      "name": "Aninha",
      "photo": "/api/uploads/00000000-0000-4000-8000-000000000001.webp",
      "roleLabel": "Aluno"
    },
    "mine": true,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:27.482Z",
    "clientMsgId": null
  }
};

export const REAL_POST_STICKER_CUSTOM: RealCapture = {
  "request": "POST /api/chat/messages {type:STICKER, sticker:custom:<id>}",
  "status": 201,
  "headers": {},
  "body": {
    "id": 25399,
    "type": "STICKER",
    "status": "PUBLISHED",
    "body": null,
    "sticker": {
      "ref": "custom:398",
      "kind": "custom",
      "url": "/api/uploads/438fe82f-664d-4a4d-92a1-47c035240bbd.webp",
      "label": "Axé do grupo"
    },
    "author": {
      "userId": 45166,
      "name": "Aninha",
      "photo": null,
      "roleLabel": "Aluno"
    },
    "mine": true,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:11.107Z",
    "clientMsgId": null
  }
};

export const REAL_POST_TEXT_STAFF_MESTRE: RealCapture = {
  "request": "POST /api/chat/messages (Mestre)",
  "status": 201,
  "headers": {},
  "body": {
    "id": 25433,
    "type": "TEXT",
    "status": "PUBLISHED",
    "body": "mensagem rcg",
    "sticker": null,
    "author": {
      "userId": 45175,
      "name": "Mestre",
      "photo": null,
      "roleLabel": "Mestre"
    },
    "mine": true,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:27.054Z",
    "clientMsgId": null
  }
};

export const REAL_POST_TEXT_STAFF_PROFESSOR: RealCapture = {
  "request": "POST /api/chat/messages (Professor)",
  "status": 201,
  "headers": {},
  "body": {
    "id": 25434,
    "type": "TEXT",
    "status": "PUBLISHED",
    "body": "mensagem rch",
    "sticker": null,
    "author": {
      "userId": 45176,
      "name": "Prof1",
      "photo": null,
      "roleLabel": "Professor"
    },
    "mine": true,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:27.079Z",
    "clientMsgId": null
  }
};

export const REAL_POST_TEXT: RealCapture = {
  "request": "POST /api/chat/messages {type:TEXT}",
  "status": 201,
  "headers": {},
  "body": {
    "id": 25429,
    "type": "TEXT",
    "status": "PUBLISHED",
    "body": "Boa noite, pessoal! 🎉",
    "sticker": null,
    "author": {
      "userId": 45179,
      "name": "Aninha",
      "photo": "/api/uploads/00000000-0000-4000-8000-000000000001.webp",
      "roleLabel": "Aluno"
    },
    "mine": true,
    "reactions": [],
    "createdAt": "2026-11-29T05:25:26.846Z",
    "clientMsgId": "3f0c3a1e-8f6d-4a52-9e6a-5a6b6e5f4d11"
  }
};

export const REAL_REACTIONS: RealCapture = {
  "request": "POST /api/chat/messages/:id/reactions",
  "status": 200,
  "headers": {},
  "body": {
    "reactions": [
      {
        "emoji": "👍",
        "count": 1,
        "mine": true
      }
    ]
  }
};

export const REAL_REPORT_RESPONSAVEL: RealCapture = {
  "request": "POST /api/chat/messages/:id/report (responsavel)",
  "status": 200,
  "headers": {},
  "body": {
    "ok": true
  }
};

export const REAL_SETTINGS_DISABLED: RealCapture = {
  "request": "GET /api/chat/settings (chat desligado)",
  "status": 200,
  "headers": {},
  "body": {
    "enabled": false,
    "canRead": false,
    "canPost": false,
    "canModerate": false,
    "isMestre": false,
    "muted": false,
    "mutedUntil": null,
    "slowModeSeconds": 0,
    "bodyMax": 500,
    "reactions": [
      "👍",
      "❤️",
      "😂",
      "🔥",
      "👏",
      "😮"
    ],
    "poll": {
      "openMs": 4000,
      "idleMs": 8000,
      "badgeMs": 45000
    }
  }
};

export const REAL_SETTINGS_MESTRE: RealCapture = {
  "request": "GET /api/chat/settings (mestre)",
  "status": 200,
  "headers": {},
  "body": {
    "enabled": true,
    "canRead": true,
    "canPost": true,
    "canModerate": true,
    "isMestre": true,
    "muted": false,
    "mutedUntil": null,
    "slowModeSeconds": 2,
    "bodyMax": 500,
    "reactions": [
      "👍",
      "❤️",
      "😂",
      "🔥",
      "👏",
      "😮"
    ],
    "poll": {
      "openMs": 4000,
      "idleMs": 8000,
      "badgeMs": 45000
    }
  }
};

export const REAL_SETTINGS: RealCapture = {
  "request": "GET /api/chat/settings (aluno)",
  "status": 200,
  "headers": {},
  "body": {
    "enabled": true,
    "canRead": true,
    "canPost": true,
    "canModerate": false,
    "isMestre": false,
    "muted": false,
    "mutedUntil": null,
    "slowModeSeconds": 2,
    "bodyMax": 500,
    "reactions": [
      "👍",
      "❤️",
      "😂",
      "🔥",
      "👏",
      "😮"
    ],
    "poll": {
      "openMs": 4000,
      "idleMs": 8000,
      "badgeMs": 45000
    }
  }
};

export const REAL_STICKER_CREATE: RealCapture = {
  "request": "POST /api/chat/stickers (multipart file + label)",
  "status": 201,
  "headers": {},
  "body": {
    "id": 398,
    "label": "Axé do grupo",
    "url": "/api/uploads/438fe82f-664d-4a4d-92a1-47c035240bbd.webp",
    "sortOrder": 0,
    "active": true
  }
};

export const REAL_STICKERS: RealCapture = {
  "request": "GET /api/chat/stickers",
  "status": 200,
  "headers": {},
  "body": [
    {
      "id": 398,
      "label": "Axé do grupo",
      "url": "/api/uploads/438fe82f-664d-4a4d-92a1-47c035240bbd.webp"
    }
  ]
};

export const REAL_UNREAD: RealCapture = {
  "request": "GET /api/chat/unread",
  "status": 200,
  "headers": {},
  "body": {
    "count": 99,
    "more": true,
    "lastId": 25626
  }
};

/** Todas as capturas, por nome de arquivo (para varreduras de chaves proibidas). */
export const ALL_REAL_CAPTURES: Array<[string, RealCapture]> = [
  ["error-blocked-word", REAL_ERROR_BLOCKED_WORD],
  ["error-contact-info", REAL_ERROR_CONTACT_INFO],
  ["error-disabled", REAL_ERROR_DISABLED],
  ["error-duplicate", REAL_ERROR_DUPLICATE],
  ["error-forbidden", REAL_ERROR_FORBIDDEN],
  ["error-moderation-not-allowed", REAL_ERROR_MODERATION_NOT_ALLOWED],
  ["error-muted", REAL_ERROR_MUTED],
  ["error-read-only", REAL_ERROR_READ_ONLY],
  ["error-slow-mode", REAL_ERROR_SLOW_MODE],
  ["error-sticker-limit", REAL_ERROR_STICKER_LIMIT],
  ["error-too-many-requests", REAL_ERROR_TOO_MANY_REQUESTS],
  ["message-deleted", REAL_MESSAGE_DELETED],
  ["message-hidden", REAL_MESSAGE_HIDDEN],
  ["message-restored", REAL_MESSAGE_RESTORED],
  ["message-sticker-removed", REAL_MESSAGE_STICKER_REMOVED],
  ["messages-304", REAL_MESSAGES_304],
  ["messages-before", REAL_MESSAGES_BEFORE],
  ["messages-live", REAL_MESSAGES_LIVE],
  ["moderation-messages-deleted-by-author", REAL_MODERATION_MESSAGES_DELETED_BY_AUTHOR],
  ["moderation-messages", REAL_MODERATION_MESSAGES],
  ["moderation-reports-deleted-by-author", REAL_MODERATION_REPORTS_DELETED_BY_AUTHOR],
  ["moderation-reports", REAL_MODERATION_REPORTS],
  ["mute-create", REAL_MUTE_CREATE],
  ["mutes", REAL_MUTES],
  ["post-sticker-builtin", REAL_POST_STICKER_BUILTIN],
  ["post-sticker-custom", REAL_POST_STICKER_CUSTOM],
  ["post-text-staff-mestre", REAL_POST_TEXT_STAFF_MESTRE],
  ["post-text-staff-professor", REAL_POST_TEXT_STAFF_PROFESSOR],
  ["post-text", REAL_POST_TEXT],
  ["reactions", REAL_REACTIONS],
  ["report-responsavel", REAL_REPORT_RESPONSAVEL],
  ["settings-disabled", REAL_SETTINGS_DISABLED],
  ["settings-mestre", REAL_SETTINGS_MESTRE],
  ["settings", REAL_SETTINGS],
  ["sticker-create", REAL_STICKER_CREATE],
  ["stickers", REAL_STICKERS],
  ["unread", REAL_UNREAD],
];
