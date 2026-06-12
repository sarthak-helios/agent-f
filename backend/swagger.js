const swaggerUi = require('swagger-ui-express');

const spec = {
  openapi: '3.0.0',
  info: {
    title: 'FieldBrief.ai Backend API',
    version: '1.0.0',
    description: 'REST API for FieldBrief.ai — multi-domain FSM demo platform. All endpoints except `/auth/login`, `/health`, and `/api/transcribe` require a Bearer JWT obtained from login.',
  },
  servers: [{ url: 'http://localhost:3001', description: 'Local / Docker' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: { error: { type: 'string', example: 'Invalid credentials' } },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 2 },
          username: { type: 'string', example: 'telecom_demo' },
          display_name: { type: 'string', example: 'Telecom Demo User' },
          domain: { type: 'string', example: 'telecom' },
          is_admin: { type: 'integer', enum: [0, 1], example: 0 },
        },
      },
      DomainConfig: {
        type: 'object',
        properties: {
          domain: { type: 'string', example: 'telecom' },
          display_name: { type: 'string', example: 'Telecom Field Service' },
          prompt_config: {
            type: 'object',
            example: {
              brief_writer_role: 'Brief Writer for telecom field service',
              nba_planner_role: 'Next Best Action Planner for telecom field technician',
              technician_label: 'technician',
              asset_label: 'network equipment',
            },
          },
          field_labels: {
            type: 'object',
            example: { asset_type: 'Equipment Type', plan_name: 'Service Plan' },
          },
        },
      },
      WorkOrderState: {
        type: 'object',
        properties: {
          read_brief: { type: 'boolean', example: true },
          read_nba: { type: 'boolean', example: false },
          read_carry: { type: 'boolean', example: false },
          completed_steps: { type: 'array', items: { type: 'boolean' }, example: [true, false, true] },
          step_notes: { type: 'object', example: { '0': 'Found loose cable at demarcation' } },
          draft_closure_note: { type: 'string', example: 'Replaced patch cable. Signal restored.' },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {

    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check',
        security: [],
        responses: {
          200: {
            description: 'Server is up',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { ok: { type: 'boolean' }, ts: { type: 'string' } } },
                example: { ok: true, ts: '2026-06-12T10:00:00.000Z' },
              },
            },
          },
        },
      },
    },

    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in and receive a JWT',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'password'],
                properties: {
                  username: { type: 'string', example: 'telecom_demo' },
                  password: { type: 'string', example: 'demo123' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Login successful',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
                    user: { $ref: '#/components/schemas/User' },
                  },
                },
              },
            },
          },
          400: { description: 'Missing username or password', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          401: { description: 'Wrong credentials', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        },
      },
    },

    '/api/me': {
      get: {
        tags: ['User'],
        summary: 'Get current user profile + domain config',
        responses: {
          200: {
            description: 'User and domain config',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    user: { $ref: '#/components/schemas/User' },
                    domain_config: { $ref: '#/components/schemas/DomainConfig' },
                  },
                },
              },
            },
          },
          401: { description: 'Missing or invalid token' },
        },
      },
    },

    '/api/workorders': {
      get: {
        tags: ['Work Orders'],
        summary: 'List work orders for the logged-in user',
        responses: {
          200: {
            description: 'Array of work order data objects',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        example: {
                          workorderid: 'WO-2026-TEL-0001',
                          jobtype: 'Outage Repair',
                          priority: 'P1',
                          location: 'Andheri East, Mumbai',
                          appointmentwindow: '09:00 - 11:00',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          401: { description: 'Missing or invalid token' },
        },
      },
    },

    '/api/workorders/upload': {
      post: {
        tags: ['Work Orders'],
        summary: 'Upload a CSV file to bulk-import work orders (admin only)',
        description: 'Accepts multipart/form-data. CSV column names are flexible — the API normalises common variants (e.g. `work_order_id`, `workorderid`, `work_order_ref`). Upserts on conflict.',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file', 'target_user_id'],
                properties: {
                  file: { type: 'string', format: 'binary', description: 'CSV file' },
                  target_user_id: { type: 'integer', description: 'User ID to assign work orders to', example: 3 },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Import summary',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    imported: { type: 'integer', example: 10 },
                    skipped: { type: 'integer', example: 1 },
                  },
                },
              },
            },
          },
          400: { description: 'No file, missing target_user_id, or CSV parse error' },
          401: { description: 'Missing or invalid token' },
          403: { description: 'Admin access required' },
          404: { description: 'Target user not found' },
        },
      },
    },

    '/api/packs/{woId}/{type}': {
      get: {
        tags: ['Packs'],
        summary: 'Get a cached AI-generated pack for a work order',
        parameters: [
          { name: 'woId', in: 'path', required: true, schema: { type: 'string' }, example: 'WO-2026-TEL-0001' },
          { name: 'type', in: 'path', required: true, schema: { type: 'string', enum: ['start', 'end'] }, example: 'start' },
        ],
        responses: {
          200: {
            description: 'Pack data',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { data: { type: 'object' } } },
              },
            },
          },
          400: { description: 'type must be start or end' },
          401: { description: 'Missing or invalid token' },
          404: { description: 'Pack not yet generated' },
        },
      },
    },

    '/api/packs': {
      post: {
        tags: ['Packs'],
        summary: 'Save (upsert) a generated pack',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['wo_id', 'pack_type', 'data'],
                properties: {
                  wo_id: { type: 'string', example: 'WO-2026-TEL-0001' },
                  pack_type: { type: 'string', enum: ['start', 'end'], example: 'start' },
                  data: { type: 'object', description: 'Full pack JSON returned by n8n' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Saved', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } },
          400: { description: 'Missing required fields' },
          401: { description: 'Missing or invalid token' },
        },
      },
    },

    '/api/state/{woId}': {
      get: {
        tags: ['State'],
        summary: 'Get read/checklist/closure state for a work order',
        description: 'Returns defaults if no state has been saved yet.',
        parameters: [
          { name: 'woId', in: 'path', required: true, schema: { type: 'string' }, example: 'WO-2026-TEL-0001' },
        ],
        responses: {
          200: {
            description: 'Work order interactive state',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkOrderState' } } },
          },
          401: { description: 'Missing or invalid token' },
          404: { description: 'Work order not found for this user' },
        },
      },
      post: {
        tags: ['State'],
        summary: 'Update state for a work order (partial update)',
        description: 'Send only the fields you want to update. Fields not included in the request body are left unchanged (COALESCE merge).',
        parameters: [
          { name: 'woId', in: 'path', required: true, schema: { type: 'string' }, example: 'WO-2026-TEL-0001' },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/WorkOrderState' },
              examples: {
                markBriefRead: { summary: 'Mark brief as read', value: { read_brief: true } },
                saveChecklist: { summary: 'Save checklist state', value: { completed_steps: [true, false, true], step_notes: { '0': 'Found loose cable' } } },
                saveClosure: { summary: 'Save draft closure note', value: { draft_closure_note: 'Replaced patch cable. Signal restored.' } },
              },
            },
          },
        },
        responses: {
          200: { description: 'Updated', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } },
          401: { description: 'Missing or invalid token' },
          404: { description: 'Work order not found for this user' },
        },
      },
    },

    '/api/logs': {
      post: {
        tags: ['Logs'],
        summary: 'Record an LLM generation attempt',
        description: 'Call once before generation with `status: "pending"`, then again after with `"success"` or `"error"`.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['wo_id', 'pack_type', 'status'],
                properties: {
                  wo_id: { type: 'string', example: 'WO-2026-TEL-0001' },
                  pack_type: { type: 'string', enum: ['start', 'end'], example: 'start' },
                  status: { type: 'string', enum: ['pending', 'success', 'error'], example: 'success' },
                  duration_ms: { type: 'integer', example: 8420 },
                  tokens_used: { type: 'integer', nullable: true, example: null },
                  error_message: { type: 'string', nullable: true, example: null },
                },
              },
              examples: {
                pending: { summary: 'Before generation', value: { wo_id: 'WO-2026-TEL-0001', pack_type: 'start', status: 'pending' } },
                success: { summary: 'After success', value: { wo_id: 'WO-2026-TEL-0001', pack_type: 'start', status: 'success', duration_ms: 8420 } },
                error: { summary: 'After failure', value: { wo_id: 'WO-2026-TEL-0001', pack_type: 'start', status: 'error', error_message: 'n8n timeout' } },
              },
            },
          },
        },
        responses: {
          200: { description: 'Logged', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } },
          401: { description: 'Missing or invalid token' },
          404: { description: 'Work order not found for this user' },
        },
      },
    },

    '/api/transcribe': {
      post: {
        tags: ['Transcription'],
        summary: 'Proxy a Groq Whisper speech-to-text request',
        description: 'Accepts a WAV audio blob as multipart/form-data. Forwards to Groq Whisper and returns the transcript. The GROQ_API_KEY is never exposed to the browser.',
        security: [],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: {
                  file: { type: 'string', format: 'binary', description: 'Audio file (WAV/WebM)' },
                  model: { type: 'string', default: 'whisper-large-v3-turbo' },
                  language: { type: 'string', default: 'en' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Transcription result',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { text: { type: 'string', example: 'The router is showing a red light.' } } },
              },
            },
          },
          500: { description: 'GROQ_API_KEY not configured or Groq error' },
        },
      },
    },

    '/admin/users': {
      get: {
        tags: ['Admin'],
        summary: 'List all users (admin only)',
        responses: {
          200: {
            description: 'All users',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { users: { type: 'array', items: { $ref: '#/components/schemas/User' } } } },
              },
            },
          },
          401: { description: 'Missing or invalid token' },
          403: { description: 'Admin access required' },
        },
      },
      post: {
        tags: ['Admin'],
        summary: 'Create a new user (admin only)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'password', 'domain'],
                properties: {
                  username: { type: 'string', example: 'electrical_demo' },
                  password: { type: 'string', example: 'demo123' },
                  display_name: { type: 'string', example: 'Electrical Demo User' },
                  domain: { type: 'string', example: 'telecom', description: 'Must match an existing domain in domain_configs' },
                  is_admin: { type: 'boolean', example: false },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: 'User created',
            content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, username: { type: 'string' } } } } },
          },
          400: { description: 'Missing fields or unknown domain' },
          401: { description: 'Missing or invalid token' },
          403: { description: 'Admin access required' },
          409: { description: 'Username already exists' },
        },
      },
    },

    '/admin/domains': {
      get: {
        tags: ['Admin'],
        summary: 'List all domain configs (admin only)',
        responses: {
          200: {
            description: 'All domain configs (without full prompt_config JSON for brevity)',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    configs: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          domain: { type: 'string' },
                          display_name: { type: 'string' },
                          created_at: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          401: { description: 'Missing or invalid token' },
          403: { description: 'Admin access required' },
        },
      },
    },

  },
};

module.exports = { swaggerUi, spec };
