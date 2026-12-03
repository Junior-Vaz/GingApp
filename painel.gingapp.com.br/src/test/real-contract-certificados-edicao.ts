// Capturado do backend REAL (e2e de edicao em lote de certificados, D:\tmp\cert-edit-capture, 03/12/2026): requisicao + status +
// cabecalhos + corpo de docs/CONTRATO_CERTIFICADOS_EDICAO_LOTE.md (bulk-delete, bulk-update, regenerate, PATCH e os erros).
// Copia byte a byte dos JSON do backend, so reformatada como objetos TypeScript: NAO EDITAR A MAO. IDs/codigos/datas sao os do
// banco de teste (organizacoes e nomes com prefixo de teste). INDUZIDO: `REAL_CERT_EDIT_BULK_UPDATE_TEMPLATE_INVALID` (o
// TEMPLATE_INVALID so acontece numa corrida; o cenario foi forcado e so o FORMATO e real). `request.body.ids` = "[301 ids]" nos BULK_LIMIT.
// Vocabulario de skipped[].reason: RELEASED | NOT_FOUND | LEVEL_INVALID | DUPLICATE_EVENT | TEMPLATE_INVALID.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** POST /certificates/bulk-delete (ids repetidos deduplicados) */
export const REAL_CERT_EDIT_BULK_DELETE_OK: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-delete",
    "body": {
      "ids": [
        15421,
        15421,
        15422
      ]
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "f497f990-14d9-4f5b-8f34-2dfda1e64cbe",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "988",
    "x-ratelimit-reset": "59",
    "content-type": "application/json; charset=utf-8",
    "content-length": "26",
    "etag": "W/\"1a-sjjkM5C1OmSHJdfbw5mwkUZHq6A\"",
    "date": "Thu, 03 Dec 2026 16:26:14 GMT",
    "connection": "close"
  },
  "body": {
    "deleted": 2,
    "skipped": []
  }
};

/** POST /certificates/bulk-delete (um liberado e um inexistente viram skipped) */
export const REAL_CERT_EDIT_BULK_DELETE_SKIPPED: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-delete",
    "body": {
      "ids": [
        15424,
        15423,
        999999999
      ]
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "0a2274fa-73ce-4dbc-bd72-4cf9fd822a09",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "987",
    "x-ratelimit-reset": "58",
    "content-type": "application/json; charset=utf-8",
    "content-length": "231",
    "etag": "W/\"e7-2KDr8TLZQPFhcdMadZTihrvuyi0\"",
    "date": "Thu, 03 Dec 2026 16:26:14 GMT",
    "connection": "close"
  },
  "body": {
    "deleted": 1,
    "skipped": [
      {
        "id": 15423,
        "reason": "RELEASED",
        "message": "Este certificado já foi liberado e não pode ser alterado nem excluído em lote."
      },
      {
        "id": 999999999,
        "reason": "NOT_FOUND",
        "message": "Certificado não encontrado."
      }
    ]
  }
};

/** POST /certificates/bulk-update com as 5 chaves (um liberado ignorado) */
export const REAL_CERT_EDIT_BULK_UPDATE_OK: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-update",
    "body": {
      "ids": [
        15440,
        15441,
        15442
      ],
      "changes": {
        "title": "Lote novo",
        "issuedAt": "2026-12-01",
        "eventId": 16750,
        "toLevelId": 8796,
        "templateId": 1591
      }
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "ed75294e-a71f-43c5-bbd1-79058548cd69",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "959",
    "x-ratelimit-reset": "57",
    "content-type": "application/json; charset=utf-8",
    "content-length": "152",
    "etag": "W/\"98-2hLstCjkKLQsd9iY9E7S759lqjM\"",
    "date": "Thu, 03 Dec 2026 16:26:15 GMT",
    "connection": "close"
  },
  "body": {
    "updated": 2,
    "skipped": [
      {
        "id": 15442,
        "reason": "RELEASED",
        "message": "Este certificado já foi liberado e não pode ser alterado nem excluído em lote."
      }
    ]
  }
};

/** POST /certificates/bulk-update (LEVEL_INVALID) */
export const REAL_CERT_EDIT_BULK_UPDATE_LEVEL_INVALID: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-update",
    "body": {
      "ids": [
        15443,
        15445
      ],
      "changes": {
        "toLevelId": 8800
      }
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "da3604eb-dfab-4a20-a8e2-90bfeaafa4ce",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "957",
    "x-ratelimit-reset": "57",
    "content-type": "application/json; charset=utf-8",
    "content-length": "152",
    "etag": "W/\"98-M4pPgh96WX4NKR03R5aDaj1zkzQ\"",
    "date": "Thu, 03 Dec 2026 16:26:15 GMT",
    "connection": "close"
  },
  "body": {
    "updated": 1,
    "skipped": [
      {
        "id": 15443,
        "reason": "LEVEL_INVALID",
        "message": "A corda precisa ser do mesmo sistema de graduação da corda atual do aluno."
      }
    ]
  }
};

/** POST /certificates/bulk-update (DUPLICATE_EVENT) */
export const REAL_CERT_EDIT_BULK_UPDATE_DUPLICATE_EVENT: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-update",
    "body": {
      "ids": [
        15447
      ],
      "changes": {
        "eventId": 16751
      }
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "0f2ee716-2e36-454e-a09d-e38492774640",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "954",
    "x-ratelimit-reset": "57",
    "content-type": "application/json; charset=utf-8",
    "content-length": "122",
    "etag": "W/\"7a-iz47lUl8awEcgK9DHKLEZZj2bsk\"",
    "date": "Thu, 03 Dec 2026 16:26:15 GMT",
    "connection": "close"
  },
  "body": {
    "updated": 0,
    "skipped": [
      {
        "id": 15447,
        "reason": "DUPLICATE_EVENT",
        "message": "Este aluno já tem certificado neste evento."
      }
    ]
  }
};

/** POST /certificates/bulk-update (TEMPLATE_INVALID) - INDUZIDO: o cenario foi forcado no teste do backend; so o FORMATO e real */
export const REAL_CERT_EDIT_BULK_UPDATE_TEMPLATE_INVALID: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-update",
    "body": {
      "ids": [
        15464,
        15465
      ],
      "changes": {
        "title": "Com modelo",
        "templateId": 1593
      }
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "58760da2-a4ed-4a85-9b10-577dd46b275a",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "936",
    "x-ratelimit-reset": "55",
    "content-type": "application/json; charset=utf-8",
    "content-length": "133",
    "etag": "W/\"85-DFACtfu61+7e6DgSXclKr7TFtEg\"",
    "date": "Thu, 03 Dec 2026 16:26:17 GMT",
    "connection": "close"
  },
  "body": {
    "updated": 1,
    "skipped": [
      {
        "id": 15465,
        "reason": "TEMPLATE_INVALID",
        "message": "Modelo de certificado inválido para este certificado."
      }
    ]
  }
};

/** POST /certificates/regenerate */
export const REAL_CERT_EDIT_REGENERATE_OK: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/regenerate",
    "body": {
      "ids": [
        15480
      ]
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "bf6f27e8-2f66-484b-9398-7c35fc1a725c",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "982",
    "x-ratelimit-reset": "54",
    "content-type": "application/json; charset=utf-8",
    "content-length": "30",
    "etag": "W/\"1e-o86HlFbjpBNHjVzCUBQU9mYAMOg\"",
    "date": "Thu, 03 Dec 2026 16:26:18 GMT",
    "connection": "close"
  },
  "body": {
    "regenerated": 1,
    "skipped": []
  }
};

/** PATCH /certificates/:id com templateId e title (rascunho) */
export const REAL_CERT_EDIT_PATCH_TEMPLATE: Json = {
  "request": {
    "method": "PATCH",
    "path": "/api/certificates/15494",
    "body": {
      "templateId": 1602,
      "title": "Título pelo PATCH"
    }
  },
  "status": 200,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "90b59c62-cbbe-4b38-870b-52887d927628",
    "x-ratelimit-limit": "600",
    "x-ratelimit-remaining": "598",
    "x-ratelimit-reset": "55",
    "content-type": "application/json; charset=utf-8",
    "content-length": "551",
    "etag": "W/\"227-k8VBchAbVWrGqCCPxFbE1VVJ0Bk\"",
    "date": "Thu, 03 Dec 2026 16:26:19 GMT",
    "connection": "close"
  },
  "body": {
    "id": 15494,
    "organizationId": 13698,
    "studentId": 39230,
    "studentGraduationId": null,
    "title": "Título pelo PATCH",
    "issuedAt": "2026-12-03T16:26:19.574Z",
    "fileUrl": null,
    "verificationCode": "cmx7rof94004pcjb8i4jf0l32",
    "createdAt": "2026-12-03T16:26:19.576Z",
    "templateId": 1602,
    "status": "DRAFT",
    "releasedAt": null,
    "eventId": null,
    "fromLevelId": null,
    "toLevelId": null,
    "signedAt": null,
    "student": {
      "id": 39230,
      "name": "[e2e-certedit] patch modelo 120",
      "photo": null
    },
    "event": null,
    "studentGraduation": null,
    "fromLevel": null,
    "toLevel": null,
    "hasSigned": false,
    "signedKind": null
  }
};

/** 409 BULK_LIMIT em bulk-delete (request.body.ids resumido como "[301 ids]") */
export const REAL_CERT_EDIT_ERROR_BULK_LIMIT_DELETE: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-delete",
    "body": {
      "ids": "[301 ids]"
    }
  },
  "status": 409,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "2457981e-972d-4dcb-aa2f-267fea376494",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "990",
    "x-ratelimit-reset": "60",
    "content-type": "application/json; charset=utf-8",
    "content-length": "140",
    "etag": "W/\"8c-gU5TzXcqU23BVzdm3OqqbYJtDcQ\"",
    "date": "Thu, 03 Dec 2026 16:26:12 GMT",
    "connection": "close"
  },
  "body": {
    "statusCode": 409,
    "error": "Conflict",
    "code": "BULK_LIMIT",
    "message": "Um lote aceita no máximo 300 certificados; divida em mais de um lote."
  }
};

/** 409 BULK_LIMIT em bulk-update */
export const REAL_CERT_EDIT_ERROR_BULK_LIMIT_UPDATE: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-update",
    "body": {
      "ids": "[301 ids]",
      "changes": {
        "title": "Título novo"
      }
    }
  },
  "status": 409,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "bfb739e8-c916-4d56-b325-957dac83b420",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "990",
    "x-ratelimit-reset": "60",
    "content-type": "application/json; charset=utf-8",
    "content-length": "140",
    "etag": "W/\"8c-gU5TzXcqU23BVzdm3OqqbYJtDcQ\"",
    "date": "Thu, 03 Dec 2026 16:26:12 GMT",
    "connection": "close"
  },
  "body": {
    "statusCode": 409,
    "error": "Conflict",
    "code": "BULK_LIMIT",
    "message": "Um lote aceita no máximo 300 certificados; divida em mais de um lote."
  }
};

/** 409 BULK_LIMIT em regenerate */
export const REAL_CERT_EDIT_ERROR_BULK_LIMIT_REGENERATE: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/regenerate",
    "body": {
      "ids": "[301 ids]"
    }
  },
  "status": 409,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "1b5c02a5-7347-4794-8bde-f028fd9062ec",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "990",
    "x-ratelimit-reset": "60",
    "content-type": "application/json; charset=utf-8",
    "content-length": "140",
    "etag": "W/\"8c-gU5TzXcqU23BVzdm3OqqbYJtDcQ\"",
    "date": "Thu, 03 Dec 2026 16:26:12 GMT",
    "connection": "close"
  },
  "body": {
    "statusCode": 409,
    "error": "Conflict",
    "code": "BULK_LIMIT",
    "message": "Um lote aceita no máximo 300 certificados; divida em mais de um lote."
  }
};

/** 409 CERTIFICATE_RELEASED no PATCH de um liberado */
export const REAL_CERT_EDIT_ERROR_CERTIFICATE_RELEASED: Json = {
  "request": {
    "method": "PATCH",
    "path": "/api/certificates/15495",
    "body": {
      "templateId": 1603
    }
  },
  "status": 409,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "a46eaa43-47a0-4807-a1ed-e977af4df736",
    "x-ratelimit-limit": "600",
    "x-ratelimit-remaining": "597",
    "x-ratelimit-reset": "55",
    "content-type": "application/json; charset=utf-8",
    "content-length": "180",
    "etag": "W/\"b4-iB+RfAvciqL1lOvj1eC989v9FsU\"",
    "date": "Thu, 03 Dec 2026 16:26:19 GMT",
    "connection": "close"
  },
  "body": {
    "statusCode": 409,
    "error": "Conflict",
    "code": "CERTIFICATE_RELEASED",
    "message": "Este certificado já foi liberado: a corda, o evento e o modelo só podem ser alterados em rascunho."
  }
};

/** 400 com changes vazio (message em texto simples, sem code) */
export const REAL_CERT_EDIT_ERROR_CHANGES_EMPTY: Json = {
  "request": {
    "method": "POST",
    "path": "/api/certificates/bulk-update",
    "body": {
      "ids": [
        15412
      ],
      "changes": {}
    }
  },
  "status": 400,
  "headers": {
    "x-powered-by": "Express",
    "x-request-id": "64288421-3fd4-40dc-af90-4bc7408be64d",
    "x-ratelimit-limit": "1000",
    "x-ratelimit-remaining": "988",
    "x-ratelimit-reset": "60",
    "content-type": "application/json; charset=utf-8",
    "content-length": "97",
    "etag": "W/\"61-PaID3zNbc+pFvbrwNBCU3/hLoKI\"",
    "date": "Thu, 03 Dec 2026 16:26:12 GMT",
    "connection": "close"
  },
  "body": {
    "message": "Informe ao menos uma alteração em changes.",
    "error": "Bad Request",
    "statusCode": 400
  }
};
