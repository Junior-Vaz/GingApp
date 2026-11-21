// Capturado do backend REAL (e2e de preparação de certificados, CERT_CAPTURE_DIR, 21/11/2026): respostas JSON de
// docs/CONTRATO_CERTIFICADOS_PREPARACAO.md (candidatos, lote, liberar, lista, /me, envio do assinado) e os cabeçalhos do ZIP.
// IDs, códigos de verificação e datas foram TROCADOS por valores estáveis (a estrutura, as chaves e os tipos são os reais);
// nomes sem o prefixo de teste. Objetos `as const`: nada é inventado à mão. O mesmo arquivo existe no painel e no app.
// Vocabulário de skipped[].reason: ALREADY_EXISTS | STUDENT_NOT_FOUND | LEVEL_INVALID (message em português vem junto).

/** GET /certificates/prepare/candidates?eventId=<id> */
export const REAL_CERT_PREP_CANDIDATES = {
  "event": {
    "id": 301,
    "title": "Batizado de Verão 2026",
    "date": "2026-12-05T15:00:00.000Z",
    "type": "BATIZADO"
  },
  "items": [
    {
      "studentId": 201,
      "name": "Ana Aluna",
      "nickname": "Aninha",
      "fullName": "Ana Maria da Aluna Silva",
      "photo": null,
      "participantStatus": "CONFIRMED",
      "currentLevel": {
        "id": 401,
        "name": "Corda Verde",
        "order": 1,
        "color": "#00AA00",
        "style": "SOLID",
        "colors": [
          "#00AA00"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "suggestedNextLevel": {
        "id": 402,
        "name": "Corda Amarela",
        "order": 2,
        "color": "#DDDD00",
        "style": "SOLID",
        "colors": [
          "#DDDD00"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "existingCertificateId": null
    },
    {
      "studentId": 202,
      "name": "Bia Novata",
      "nickname": null,
      "fullName": null,
      "photo": null,
      "participantStatus": "ATTENDED",
      "currentLevel": null,
      "suggestedNextLevel": {
        "id": 401,
        "name": "Corda Verde",
        "order": 1,
        "color": "#00AA00",
        "style": "SOLID",
        "colors": [
          "#00AA00"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "existingCertificateId": null
    },
    {
      "studentId": 203,
      "name": "Caio Filho",
      "nickname": null,
      "fullName": null,
      "photo": null,
      "participantStatus": "INVITED",
      "currentLevel": {
        "id": 402,
        "name": "Corda Amarela",
        "order": 2,
        "color": "#DDDD00",
        "style": "SOLID",
        "colors": [
          "#DDDD00"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "suggestedNextLevel": {
        "id": 403,
        "name": "Corda Azul",
        "order": 3,
        "color": "#0000CC",
        "style": "SOLID",
        "colors": [
          "#0000CC"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "existingCertificateId": null
    },
    {
      "studentId": 204,
      "name": "Dani Ultima",
      "nickname": null,
      "fullName": null,
      "photo": null,
      "participantStatus": "WAITLIST",
      "currentLevel": {
        "id": 404,
        "name": "Corda Preta",
        "order": 4,
        "color": "#111111",
        "style": "SOLID",
        "colors": [
          "#111111"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "suggestedNextLevel": null,
      "existingCertificateId": null
    },
    {
      "studentId": 205,
      "name": "Edu Outro",
      "nickname": null,
      "fullName": null,
      "photo": null,
      "participantStatus": "CONFIRMED",
      "currentLevel": {
        "id": 401,
        "name": "Corda Verde",
        "order": 1,
        "color": "#00AA00",
        "style": "SOLID",
        "colors": [
          "#00AA00"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "suggestedNextLevel": {
        "id": 402,
        "name": "Corda Amarela",
        "order": 2,
        "color": "#DDDD00",
        "style": "SOLID",
        "colors": [
          "#DDDD00"
        ],
        "tipStart": null,
        "tipEnd": null,
        "graduationSystemId": 701
      },
      "existingCertificateId": null
    }
  ],
  "levels": [
    {
      "id": 401,
      "name": "Corda Verde",
      "order": 1,
      "color": "#00AA00",
      "style": "SOLID",
      "colors": [
        "#00AA00"
      ],
      "tipStart": null,
      "tipEnd": null,
      "graduationSystemId": 701
    },
    {
      "id": 402,
      "name": "Corda Amarela",
      "order": 2,
      "color": "#DDDD00",
      "style": "SOLID",
      "colors": [
        "#DDDD00"
      ],
      "tipStart": null,
      "tipEnd": null,
      "graduationSystemId": 701
    },
    {
      "id": 403,
      "name": "Corda Azul",
      "order": 3,
      "color": "#0000CC",
      "style": "SOLID",
      "colors": [
        "#0000CC"
      ],
      "tipStart": null,
      "tipEnd": null,
      "graduationSystemId": 701
    },
    {
      "id": 404,
      "name": "Corda Preta",
      "order": 4,
      "color": "#111111",
      "style": "SOLID",
      "colors": [
        "#111111"
      ],
      "tipStart": null,
      "tipEnd": null,
      "graduationSystemId": 701
    }
  ]
} as const;

/** POST /certificates/bulk */
export const REAL_CERT_PREP_BULK = {
  "created": [
    {
      "id": 101,
      "studentId": 201
    },
    {
      "id": 102,
      "studentId": 203
    },
    {
      "id": 103,
      "studentId": 202
    },
    {
      "id": 104,
      "studentId": 204
    },
    {
      "id": 105,
      "studentId": 205
    }
  ],
  "skipped": [
    {
      "studentId": 201,
      "reason": "ALREADY_EXISTS",
      "message": "Aluno repetido na lista."
    },
    {
      "studentId": 206,
      "reason": "STUDENT_NOT_FOUND",
      "message": "Aluno inválido para esta organização."
    }
  ]
} as const;

/** POST /certificates/release */
export const REAL_CERT_PREP_RELEASE = {
  "released": 5,
  "skipped": 0
} as const;

/** GET /certificates?eventId=<id> (um rascunho, liberados e dois com arquivo assinado: PDF e imagem) */
export const REAL_CERT_PREP_LIST = [
  {
    "id": 105,
    "organizationId": 601,
    "studentId": 205,
    "studentGraduationId": null,
    "title": "Título corrigido do lote",
    "issuedAt": "2026-11-21T19:43:38.000Z",
    "fileUrl": null,
    "verificationCode": "clcert0000000000000000001",
    "createdAt": "2026-11-21T19:43:39.000Z",
    "templateId": 501,
    "status": "DRAFT",
    "releasedAt": null,
    "eventId": 301,
    "fromLevelId": 401,
    "toLevelId": 403,
    "signedAt": null,
    "student": {
      "id": 205,
      "name": "Edu Outro",
      "photo": null
    },
    "event": {
      "id": 301,
      "title": "Batizado de Verão 2026",
      "date": "2026-12-05T15:00:00.000Z"
    },
    "studentGraduation": null,
    "fromLevel": {
      "id": 401,
      "name": "Corda Verde",
      "order": 1,
      "color": "#00AA00",
      "style": "SOLID",
      "colors": [
        "#00AA00"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "toLevel": {
      "id": 403,
      "name": "Corda Azul",
      "order": 3,
      "color": "#0000CC",
      "style": "SOLID",
      "colors": [
        "#0000CC"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "hasSigned": false,
    "signedKind": null
  },
  {
    "id": 104,
    "organizationId": 601,
    "studentId": 204,
    "studentGraduationId": null,
    "title": "Batizado e troca de corda",
    "issuedAt": "2026-11-21T19:43:38.000Z",
    "fileUrl": null,
    "verificationCode": "clcert0000000000000000002",
    "createdAt": "2026-11-21T19:43:39.000Z",
    "templateId": 501,
    "status": "RELEASED",
    "releasedAt": "2026-11-21T19:43:40.000Z",
    "eventId": 301,
    "fromLevelId": 404,
    "toLevelId": null,
    "signedAt": null,
    "student": {
      "id": 204,
      "name": "Dani Ultima",
      "photo": null
    },
    "event": {
      "id": 301,
      "title": "Batizado de Verão 2026",
      "date": "2026-12-05T15:00:00.000Z"
    },
    "studentGraduation": null,
    "fromLevel": {
      "id": 404,
      "name": "Corda Preta",
      "order": 4,
      "color": "#111111",
      "style": "SOLID",
      "colors": [
        "#111111"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "toLevel": null,
    "hasSigned": false,
    "signedKind": null
  },
  {
    "id": 103,
    "organizationId": 601,
    "studentId": 202,
    "studentGraduationId": null,
    "title": "Batizado e troca de corda",
    "issuedAt": "2026-11-21T19:43:38.000Z",
    "fileUrl": null,
    "verificationCode": "clcert0000000000000000003",
    "createdAt": "2026-11-21T19:43:39.000Z",
    "templateId": 501,
    "status": "RELEASED",
    "releasedAt": "2026-11-21T19:43:40.000Z",
    "eventId": 301,
    "fromLevelId": null,
    "toLevelId": 401,
    "signedAt": null,
    "student": {
      "id": 202,
      "name": "Bia Novata",
      "photo": null
    },
    "event": {
      "id": 301,
      "title": "Batizado de Verão 2026",
      "date": "2026-12-05T15:00:00.000Z"
    },
    "studentGraduation": null,
    "fromLevel": null,
    "toLevel": {
      "id": 401,
      "name": "Corda Verde",
      "order": 1,
      "color": "#00AA00",
      "style": "SOLID",
      "colors": [
        "#00AA00"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "hasSigned": false,
    "signedKind": null
  },
  {
    "id": 102,
    "organizationId": 601,
    "studentId": 203,
    "studentGraduationId": null,
    "title": "Batizado e troca de corda",
    "issuedAt": "2026-11-21T19:43:38.000Z",
    "fileUrl": null,
    "verificationCode": "clcert0000000000000000004",
    "createdAt": "2026-11-21T19:43:39.000Z",
    "templateId": 501,
    "status": "RELEASED",
    "releasedAt": "2026-11-21T19:43:40.000Z",
    "eventId": 301,
    "fromLevelId": 402,
    "toLevelId": 403,
    "signedAt": "2026-11-21T19:43:41.000Z",
    "student": {
      "id": 203,
      "name": "Caio Filho",
      "photo": null
    },
    "event": {
      "id": 301,
      "title": "Batizado de Verão 2026",
      "date": "2026-12-05T15:00:00.000Z"
    },
    "studentGraduation": null,
    "fromLevel": {
      "id": 402,
      "name": "Corda Amarela",
      "order": 2,
      "color": "#DDDD00",
      "style": "SOLID",
      "colors": [
        "#DDDD00"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "toLevel": {
      "id": 403,
      "name": "Corda Azul",
      "order": 3,
      "color": "#0000CC",
      "style": "SOLID",
      "colors": [
        "#0000CC"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "hasSigned": true,
    "signedKind": "image"
  },
  {
    "id": 101,
    "organizationId": 601,
    "studentId": 201,
    "studentGraduationId": null,
    "title": "Batizado e troca de corda",
    "issuedAt": "2026-11-21T19:43:38.000Z",
    "fileUrl": null,
    "verificationCode": "clcert0000000000000000005",
    "createdAt": "2026-11-21T19:43:39.000Z",
    "templateId": 501,
    "status": "RELEASED",
    "releasedAt": "2026-11-21T19:43:42.000Z",
    "eventId": 301,
    "fromLevelId": 401,
    "toLevelId": 402,
    "signedAt": "2026-11-21T19:43:43.000Z",
    "student": {
      "id": 201,
      "name": "Ana Aluna",
      "photo": null
    },
    "event": {
      "id": 301,
      "title": "Batizado de Verão 2026",
      "date": "2026-12-05T15:00:00.000Z"
    },
    "studentGraduation": null,
    "fromLevel": {
      "id": 401,
      "name": "Corda Verde",
      "order": 1,
      "color": "#00AA00",
      "style": "SOLID",
      "colors": [
        "#00AA00"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "toLevel": {
      "id": 402,
      "name": "Corda Amarela",
      "order": 2,
      "color": "#DDDD00",
      "style": "SOLID",
      "colors": [
        "#DDDD00"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "hasSigned": true,
    "signedKind": "pdf"
  }
] as const;

/** GET /certificates/me (aluno: só liberados) */
export const REAL_CERT_PREP_ME = [
  {
    "id": 101,
    "organizationId": 601,
    "studentId": 201,
    "studentGraduationId": null,
    "title": "Batizado e troca de corda",
    "issuedAt": "2026-11-21T19:43:38.000Z",
    "fileUrl": null,
    "verificationCode": "clcert0000000000000000005",
    "createdAt": "2026-11-21T19:43:39.000Z",
    "templateId": 501,
    "status": "RELEASED",
    "releasedAt": "2026-11-21T19:43:40.000Z",
    "eventId": 301,
    "fromLevelId": 401,
    "toLevelId": 402,
    "signedAt": null,
    "student": {
      "id": 201,
      "name": "Ana Aluna",
      "photo": null
    },
    "event": {
      "id": 301,
      "title": "Batizado de Verão 2026",
      "date": "2026-12-05T15:00:00.000Z"
    },
    "studentGraduation": null,
    "fromLevel": {
      "id": 401,
      "name": "Corda Verde",
      "order": 1,
      "color": "#00AA00",
      "style": "SOLID",
      "colors": [
        "#00AA00"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "toLevel": {
      "id": 402,
      "name": "Corda Amarela",
      "order": 2,
      "color": "#DDDD00",
      "style": "SOLID",
      "colors": [
        "#DDDD00"
      ],
      "tipStart": null,
      "tipEnd": null
    },
    "hasSigned": false,
    "signedKind": null
  }
] as const;

/** POST /certificates/:id/signed (multipart, campo file) */
export const REAL_CERT_PREP_SIGNED_UPLOAD = {
  "id": 101,
  "organizationId": 601,
  "studentId": 201,
  "studentGraduationId": null,
  "title": "Batizado e troca de corda",
  "issuedAt": "2026-11-21T19:43:38.000Z",
  "fileUrl": null,
  "verificationCode": "clcert0000000000000000005",
  "createdAt": "2026-11-21T19:43:39.000Z",
  "templateId": 501,
  "status": "RELEASED",
  "releasedAt": "2026-11-21T19:43:42.000Z",
  "eventId": 301,
  "fromLevelId": 401,
  "toLevelId": 402,
  "signedAt": "2026-11-21T19:43:44.000Z",
  "student": {
    "id": 201,
    "name": "Ana Aluna",
    "photo": null
  },
  "event": {
    "id": 301,
    "title": "Batizado de Verão 2026",
    "date": "2026-12-05T15:00:00.000Z"
  },
  "studentGraduation": null,
  "fromLevel": {
    "id": 401,
    "name": "Corda Verde",
    "order": 1,
    "color": "#00AA00",
    "style": "SOLID",
    "colors": [
      "#00AA00"
    ],
    "tipStart": null,
    "tipEnd": null
  },
  "toLevel": {
    "id": 402,
    "name": "Corda Amarela",
    "order": 2,
    "color": "#DDDD00",
    "style": "SOLID",
    "colors": [
      "#DDDD00"
    ],
    "tipStart": null,
    "tipEnd": null
  },
  "hasSigned": true,
  "signedKind": "pdf"
} as const;

/** cabeçalhos de GET /certificates/export?eventId=<id> (corpo = application/zip) */
export const REAL_CERT_PREP_EXPORT_HEADERS = {
  "content-type": "application/zip",
  "content-disposition": "attachment; filename=\"certificados-batizado-de-verao-2026-11-21.zip\"",
  "cache-control": "no-store",
  "x-certificates-included": "5",
  "x-certificates-skipped": "0"
} as const;
