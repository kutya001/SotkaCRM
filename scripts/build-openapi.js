const fs = require('fs');
const path = require('path');

const openapi = {
  openapi: "3.0.3",
  info: {
    title: "SotkaCRM REST API & Gateway",
    // Версия приложения (package.json = первая запись lib/changelog.ts)
    version: require('../package.json').version,
    description: "Формализованная спецификация REST API SotkaCRM (v1) и интеграционного шлюза Sotka HQ. Охватывает авторизацию, управление лидами (с инвариантом soft-delete/отмены), базой продавцов, подключениями, выплатами сотрудникам, тарифами, ставками и аналитикой."
  },
  servers: [
    {
      url: "http://localhost:3000",
      description: "Локальный сервер разработки"
    },
    {
      url: "https://sotkacrm.vercel.app",
      description: "Production среда (Vercel)"
    }
  ],
  tags: [
    { name: "Authentication", description: "Управление сессией, вход, выход и данные текущего пользователя" },
    { name: "Dashboard", description: "Сводные KPI, воронка конверсии и журнал недавней активности" },
    { name: "Leads", description: "Воронка лидов: инвариант не удаляемости (soft-delete в статус 'Отмена'), связывание с продавцами, WhatsApp-клиент и скрипты" },
    { name: "Sellers", description: "Реестр продавцов: проверка свободных лидов, изоляция (approved), связывание и синхронизация" },
    { name: "Connections", description: "Связи лидов и продавцов, жизненный цикл клиента (новый, подключен, сопровождение) и ежемесячный биллинг" },
    { name: "Payouts", description: "Выплаты, авансы, удержания сотрудникам и калькулятор бонусов" },
    { name: "Employees", description: "Администрирование пользователей, ролевая модель (RBAC), цветовая дифференциация и пароли" },
    { name: "Rates", description: "Индивидуальные ставки сотрудников (% за подключение и % за сопровождение) с помесячной историей" },
    { name: "Plans", description: "Тарифная сетка, аудит изменений цен и исторические интервалы" },
    { name: "Analytics", description: "Сквозная аналитика: воронка, эффективность сотрудников, экспорт реестров" },
    { name: "Profile", description: "Персональный профиль, смена пароля, настройки интерфейса и проверка прав" },
    { name: "Sync Gateway", description: "Внутренние эндпоинты синхронизации SotkaCRM" },
    { name: "Sotka HQ Sellers", description: "Контракты интеграции с внешним API продавцов Sotka HQ" }
  ],
  paths: {
    // 1. AUTH
    "/api/v1/auth/login": {
      post: {
        tags: ["Authentication"],
        summary: "Авторизация пользователя по логину и паролю",
        description: "Выполняет аутентификацию в Supabase Auth и возвращает JWT-токен, сессию и профиль сотрудника.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["login", "password"],
                properties: {
                  login: { type: "string", example: "admin" },
                  password: { type: "string", format: "password", example: "password123" }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Успешная авторизация",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    user: { type: "object" },
                    profile: { $ref: "#/components/schemas/EmployeeProfile" }
                  }
                }
              }
            }
          },
          400: { description: "Неверный логин или пароль", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
          429: {
            description: "Превышен лимит запросов на авторизацию (максимум 5 запросов в минуту)",
            headers: {
              "Retry-After": { "$ref": "#/components/headers/Retry-After" },
              "X-RateLimit-Limit": { "$ref": "#/components/headers/X-RateLimit-Limit" },
              "X-RateLimit-Remaining": { "$ref": "#/components/headers/X-RateLimit-Remaining" },
              "X-RateLimit-Reset": { "$ref": "#/components/headers/X-RateLimit-Reset" },
              "Server-Timing": { "$ref": "#/components/headers/Server-Timing" }
            },
            content: { "application/json": { schema: { $ref: "#/components/schemas/RateLimitErrorResponse" } } }
          }
        }
      }
    },
    "/api/v1/auth/logout": {
      post: {
        tags: ["Authentication"],
        summary: "Завершение текущей пользовательской сессии",
        responses: {
          200: { description: "Сессия успешно завершена", content: { "application/json": { schema: { type: "object", properties: { success: { type: "boolean", example: true } } } } } }
        }
      }
    },
    "/api/v1/auth/me": {
      get: {
        tags: ["Authentication"],
        summary: "Данные текущей активной сессии",
        description: "Возвращает информацию об аутентифицированном пользователе, его роли (admin, supervisor, consultant, smm) и правах.",
        responses: {
          200: {
            description: "Профиль авторизованного пользователя",
            content: { "application/json": { schema: { type: "object", properties: { user_id: { type: "string" }, role: { type: "string" }, full_name: { type: "string" } } } } }
          },
          401: { description: "Пользователь не авторизован", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
        }
      }
    },

    // 2. DASHBOARD
    "/api/v1/dashboard/lead-matrix": {
      get: {
        tags: ["Dashboard"],
        summary: "Лиды по сотрудникам и статусам",
        description: "Матрица «ответственный × статус» по всем лидам: строки — сотрудники (действующие; отключенные и удаленные — если есть лиды; «Без ответственного» — последней), итоги по статусам, всего и в работе (без «Подписан» и «Отмена»). Права dashboard.menu и leads.view_all.",
        responses: {
          200: {
            description: "Сводка",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    statuses: { type: "array", items: { type: "string" } },
                    rows: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          user_id: { type: "string", nullable: true },
                          full_name: { type: "string", example: "Айбек" },
                          color: { type: "string", nullable: true },
                          is_active: { type: "boolean" },
                          counts: { type: "object", additionalProperties: { type: "integer" }, example: { "Открыт": 3, "Встреча": 1 } },
                          total: { type: "integer" },
                          in_work: { type: "integer" }
                        }
                      }
                    },
                    totals: { type: "object", additionalProperties: { type: "integer" } },
                    total: { type: "integer" },
                    in_work: { type: "integer" }
                  }
                }
              }
            }
          },
          403: { description: "Нет права видеть все лиды" }
        }
      }
    },
    "/api/v1/dashboard/today": {
      get: {
        tags: ["Dashboard"],
        summary: "Мои дела на сегодня и значки меню",
        description: "Пункты по правам сотрудника; нет права — нет ключа, сбой счетчика — null. leads_due — лиды со сроком на сегодня (leads.menu), leads_new — в статусе «Открыт» (leads.assign), connections_pending — ожидают подтверждения (connections.confirm), tasks_due — мои открытые задачи со сроком сегодня или раньше (tasks.menu), payroll_to_pay — остаток к выплате за текущий месяц (payouts.create и все выплаты).",
        responses: {
          200: {
            description: "Счетчики",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    leads_due: { type: "integer", nullable: true },
                    leads_new: { type: "integer", nullable: true },
                    connections_pending: { type: "integer", nullable: true },
                    tasks_due: { type: "integer", nullable: true },
                    payroll_to_pay: {
                      type: "object",
                      nullable: true,
                      properties: { employees: { type: "integer" }, amount: { type: "number" }, month: { type: "string", example: "2026-12" } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dashboard/kpi": {
      get: {
        tags: ["Dashboard"],
        summary: "Оперативные KPI-показатели системы",
        description: "Возвращает агрегированные метрики воронки лидов, активных продавцов, подключений и объема выплат за текущий месяц с учетом роли пользователя.",
        responses: {
          200: {
            description: "Сводные KPI",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    total_leads: { type: "integer", example: 120 },
                    open_leads: { type: "integer", example: 45 },
                    signed_leads: { type: "integer", example: 38 },
                    cancelled_leads: { type: "integer", example: 12 },
                    conversion_rate: { type: "number", example: 31.7 },
                    active_sellers: { type: "integer", example: 84 },
                    total_sellers_balance: { type: "number", example: 320500 },
                    total_connections: { type: "integer", example: 92 },
                    month_payouts: { type: "number", example: 145000 }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dashboard/funnel": {
      get: {
        tags: ["Dashboard"],
        summary: "Распределение лидов по этапам воронки",
        description: "Возвращает количество лидов на каждом этапе воронки продаж (Открыт, Обработан, Назначен, Подписан, Отмена).",
        responses: {
          200: {
            description: "Статистика воронки",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    stages: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          stage: { type: "string" },
                          label: { type: "string" },
                          count: { type: "integer" }
                        }
                      }
                    },
                    total: { type: "integer" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/dashboard/activity": {
      get: {
        tags: ["Dashboard"],
        summary: "Журнал недавних событий и активности по лидам",
        responses: {
          200: {
            description: "Список последних действий",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    recent_leads: { type: "array", items: { $ref: "#/components/schemas/LeadItem" } }
                  }
                }
              }
            }
          }
        }
      }
    },

    // 3. LEADS
    "/api/v1/leads": {
      get: {
        tags: ["Leads"],
        summary: "Страница реестра лидов: поиск, фильтры колонок и сортировка на сервере",
        description: "Серверный режим таблицы (миграция 069, представление crm_leads_registry). Право leads.menu; без leads.view_all — только лиды, где сотрудник ответственный или автор. Неизвестные поля сортировки и фильтров пропускаются. Страница за концом списка — пустой items и общий total.",
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", default: 1, minimum: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 50, minimum: 1, maximum: 500 } },
          { name: "search", in: "query", schema: { type: "string", maxLength: 200 }, description: "Подстрока в имени, номере, Instagram, комментарии, анкете, статусе, ответственном; номер — в любой записи (+996…, 0…, без кода)" },
          { name: "tab", in: "query", schema: { type: "string", enum: ["all", "today", "Открыт", "Нет ответа", "Обработан", "Назначен", "Встреча", "Перезвонить", "Отложен", "Пробный период", "Подписан", "Отмена"] }, description: "Вкладка: статус или today — срок следующего шага наступил (до конца дня по Бишкеку). Прежнее имя параметра — status" },
          { name: "assigned_to", in: "query", schema: { type: "string" }, description: "Идентификатор ответственного, unassigned — без ответственного, all — все" },
          { name: "sort", in: "query", schema: { type: "string", example: "status:asc,created_at:desc" }, description: "Уровни сортировки «поле:asc|desc» через запятую (до 4): lead_id, client_name, point_name, instagram, phone, status (порядок воронки), next_step, assigned_to (по имени), owner_name, address, created_at. Пустые значения — в конце. По умолчанию — created_at:desc, у today — next_step:asc. Прежние sort_by / sort_order принимаются" },
          { name: "filters", in: "query", schema: { type: "string", example: '{"status":{"selectedValues":["Встреча","Перезвонить"]},"created_at":{"rangeMin":"2026-12-01"}}' }, description: "JSON: ключ колонки → { search, selectedValues ('' — не указано), rangeMin, rangeMax (даты ГГГГ-ММ-ДД по Бишкеку) }. Колонки — как в sort, плюс preferred_plan_id, comment и operator (beeline, o, mega, '' — не определен)" }
        ],
        responses: {
          200: {
            description: "Страница лидов",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: {
                      type: "array",
                      items: {
                        allOf: [
                          { $ref: "#/components/schemas/LeadItem" },
                          { type: "object", properties: { duplicate_count: { type: "integer", description: "Сколько еще лидов с тем же номером видит сотрудник" } } }
                        ]
                      }
                    },
                    total: { type: "integer", description: "Всего лидов в отборе" },
                    page: { type: "integer" },
                    limit: { type: "integer" },
                    status_schema_ready: { type: "boolean", description: "Всегда true (оставлено для совместимости)" },
                    profile_schema_ready: { type: "boolean" },
                    trial_schema_ready: { type: "boolean" },
                    postponed_schema_ready: { type: "boolean" }
                  }
                }
              }
            }
          },
          400: { description: "Неверный идентификатор ответственного", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
        }
      },
      post: {
        tags: ["Leads"],
        summary: "Создание новой входящей карточки лида",
        description: "Создает лид в статусе 'Открыт'. Доступно ролям SMM и Admin (консультантам запрещено).",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/LeadCreatePayload" } } }
        },
        responses: {
          201: { description: "Лид успешно создан", content: { "application/json": { schema: { $ref: "#/components/schemas/LeadItem" } } } },
          422: { description: "Ошибка валидации входных данных", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
        }
      }
    },
    "/api/v1/leads/{id}": {
      get: {
        tags: ["Leads"],
        summary: "Детальная карточка лида по ID",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: { description: "Карточка лида", content: { "application/json": { schema: { $ref: "#/components/schemas/LeadItem" } } } },
          404: { description: "Лид не найден" }
        }
      },
      patch: {
        tags: ["Leads"],
        summary: "Редактирование полей лида",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/LeadUpdatePayload" } } }
        },
        responses: {
          200: { description: "Лид обновлен", content: { "application/json": { schema: { $ref: "#/components/schemas/LeadItem" } } } }
        }
      },
      delete: {
        tags: ["Leads"],
        summary: "Отмена лида (Инвариант: soft-delete)",
        description: "ФИЗИЧЕСКОЕ УДАЛЕНИЕ ЗАПРЕЩЕНО триггером prevent_lead_delete. Метод переводит лид в статус 'Отмена' с фиксацией причины.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: { description: "Лид переведен в статус 'Отмена'", content: { "application/json": { schema: { type: "object", properties: { success: { type: "boolean", example: true }, status: { type: "string", example: "Отмена" } } } } } }
        }
      }
    },
    "/api/v1/leads/{id}/status": {
      patch: {
        tags: ["Leads"],
        summary: "Смена статуса лида по воронке",
        description: "Тот же статус «Встреча» / «Перезвонить» с новой датой — перенос встречи или звонка без смены статуса (право на этот статус, лид в области видимости). Комментарий сохраняется в историю после смены статуса; в ответе comment_saved — true, false (статус сменен, запись истории не сохранилась) или null (записывать было нечего).",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: { type: "string", enum: ["Открыт", "Нет ответа", "Обработан", "Назначен", "Встреча", "Перезвонить", "Отложен", "Пробный период", "Подписан", "Отмена"] },
                  cancel_reason_code: {
                    type: "string",
                    enum: ["no_legal_entity", "too_expensive", "has_software", "no_answer", "not_target", "trial_not_renewed", "other"],
                    description: "Причина отмены из списка — для статуса «Отмена»"
                  },
                  cancel_reason: { type: "string", description: "Комментарий к причине отмены (для «other» — обязателен, не менее 3 символов); без кода — свободный текст не менее 3 символов" },
                  meeting_at: { type: "string", format: "date-time", description: "Обязательно для статуса «Встреча»" },
                  next_contact_at: { type: "string", format: "date-time", description: "Обязательно для статуса «Перезвонить»" },
                  trial_until: { type: "string", format: "date-time", description: "Обязательно для статуса «Пробный период» — окончание пробного периода" },
                  postponed_until: { type: "string", format: "date-time", description: "Обязательно для статуса «Отложен» — когда вернуться к клиенту" },
                  client_name: { type: "string", minLength: 2, maxLength: 200, description: "Уточнение имени клиента — только для статусов с датой («Встреча», «Перезвонить», «Отложен», «Пробный период»); номер телефона этим маршрутом не меняется" },
                  comment: { type: "string", maxLength: 3000, description: "Комментарий к смене статуса — запись в истории комментариев лида с отметкой статуса и даты. Причина отмены попадает в историю всегда" },
                  point_name: { type: "string", nullable: true, maxLength: 200, description: "Уточнение анкеты — только для «Встреча» / «Перезвонить» (иначе 422 PROFILE_NOT_ALLOWED); пустая строка или null очищает поле" },
                  owner_name: { type: "string", nullable: true, maxLength: 150, description: "Уточнение анкеты — только для «Встреча» / «Перезвонить»" },
                  address: { type: "string", nullable: true, maxLength: 300, description: "Уточнение анкеты — только для «Встреча» / «Перезвонить»" },
                  preferred_plan_id: { type: "string", nullable: true, maxLength: 50, description: "Желаемый тариф из справочника plans — только для «Встреча» / «Перезвонить» (нет такого тарифа — 422 PLAN_NOT_FOUND)" }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Статус успешно изменен", content: { "application/json": { schema: { $ref: "#/components/schemas/LeadItem" } } } }
        }
      }
    },
    "/api/v1/leads/{id}/assigned": {
      patch: {
        tags: ["Leads"],
        summary: "Назначение / сброс ответственного консультанта",
        description: "Доступно только администратору. При назначении консультанта лид автоматически переходит в статус 'Назначен'. При сбросе возвращается в 'Обработан'.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  assigned_to: { type: "string", nullable: true, format: "uuid" }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Консультант назначен", content: { "application/json": { schema: { type: "object", properties: { success: { type: "boolean" } } } } } }
        }
      }
    },
    "/api/v1/leads/{id}/link-seller": {
      post: {
        tags: ["Leads"],
        summary: "Ручное связывание лида с продавцом",
        description: "Связывает лид с продавцом по номеру seller_phone, переводит лид в статус 'Подписан', фиксирует запись в connections и начисляет бонус консультанту.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["seller_phone"],
                properties: {
                  seller_phone: { type: "string", example: "996555123456" },
                  manager_id: { type: "string", format: "uuid" },
                  comment: { type: "string", maxLength: 3000, description: "Комментарий к привязке — запись в истории лида «Статус «Подписан» (продавец …): …»" }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Лид успешно связан", content: { "application/json": { schema: { type: "object", properties: { success: { type: "boolean" }, connection_id: { type: "string" } } } } } }
        }
      },
      delete: {
        tags: ["Leads"],
        summary: "Разрыв связки лида с продавцом",
        description: "Удаляет связку продавца и лида (только admin).",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: { description: "Связка удалена" }
        }
      }
    },
    "/api/v1/leads/{id}/whatsapp": {
      get: {
        tags: ["Leads"],
        summary: "Генерация прямой ссылки на диалог в WhatsApp",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: {
            description: "Ссылка WhatsApp",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    phone: { type: "string" },
                    client_name: { type: "string" },
                    direct_url: { type: "string", example: "https://wa.me/996555123456" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/leads/{id}/history": {
      get: {
        tags: ["Leads"],
        summary: "Журнал изменений лида",
        description: "События из lead_events (057): кто, когда и что изменил — {поле: [было, стало]}. Права leads.menu и лид в области видимости. users и plans — имена для показа.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: {
            description: "События от старых к новым",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    events: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          event_id: { type: "string" },
                          event_type: { type: "string", enum: ["created", "updated"] },
                          created_at: { type: "string", format: "date-time" },
                          actor: { type: "object", nullable: true, properties: { user_id: { type: "string" }, name: { type: "string" }, color: { type: "string", nullable: true } } },
                          changes: { type: "object", additionalProperties: { type: "array", minItems: 2, maxItems: 2, items: {} }, example: { status: ["Назначен", "Встреча"] } }
                        }
                      }
                    },
                    users: { type: "object", additionalProperties: { type: "string" } },
                    plans: { type: "object", additionalProperties: { type: "string" } },
                    history_available: { type: "boolean" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/employees/names": {
      get: {
        tags: ["Employees"],
        summary: "Справочник имен сотрудников",
        description: "Короткое имя (057) и полное ФИО для интерфейса. Любой вошедший сотрудник.",
        responses: {
          200: {
            description: "Сотрудники",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          user_id: { type: "string" },
                          full_name: { type: "string" },
                          short_name: { type: "string", nullable: true },
                          color: { type: "string", nullable: true }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/settings/operators": {
      get: {
        tags: ["Leads"],
        summary: "Коды мобильных операторов Кыргызстана",
        description: "Первые 3 цифры номера для Beeline, О! и MEGA: правка администратора (миграция 060) или значения по умолчанию. Любой вошедший сотрудник. can_manage — есть ли право leads.operators.",
        responses: {
          200: {
            description: "Коды операторов",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    operators: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          id: { type: "string", enum: ["beeline", "o", "mega"] },
                          name: { type: "string", example: "Beeline" },
                          company: { type: "string", example: "Скай Мобайл" },
                          prefixes: { type: "array", items: { type: "string", pattern: "^[0-9]{3}$" }, example: ["600", "770"] },
                          customized: { type: "boolean", description: "Коды изменены администратором" }
                        }
                      }
                    },
                    defaults: { type: "object", description: "Коды по умолчанию: { beeline: [...], o: [...], mega: [...] }" },
                    schema_ready: { type: "boolean", description: "false — миграция 060 не применена" },
                    can_manage: { type: "boolean" }
                  }
                }
              }
            }
          }
        }
      },
      put: {
        tags: ["Leads"],
        summary: "Сохранить коды мобильных операторов",
        description: "Право leads.operators. Коды из 3 цифр, один код — у одного оператора, у каждого хотя бы один (не больше 300). Ответ — как у GET.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["operators"],
                properties: {
                  operators: {
                    type: "object",
                    required: ["beeline", "o", "mega"],
                    properties: {
                      beeline: { type: "array", items: { type: "string", pattern: "^[0-9]{3}$" } },
                      o: { type: "array", items: { type: "string", pattern: "^[0-9]{3}$" } },
                      mega: { type: "array", items: { type: "string", pattern: "^[0-9]{3}$" } }
                    }
                  }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Коды сохранены" },
          403: { description: "Нет права leads.operators" },
          422: { description: "Ошибка в кодах (повтор между операторами, не 3 цифры, пустой список)" },
          503: { description: "Миграция 060 не применена" }
        }
      }
    },
    "/api/v1/leads/plans": {
      get: {
        tags: ["Leads"],
        summary: "Тарифы для поля «Желаемый тариф»",
        description: "Справочник plans (включая недействующие тарифы) для выбора в карточке лида. Право leads.menu.",
        responses: {
          200: {
            description: "Тарифы по цене",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          plan_id: { type: "string", example: "PLN-PREM" },
                          plan_name: { type: "string", example: "Премиум" },
                          price: { type: "number", example: 2599 },
                          billing_period: { type: "string", example: "Месяц" },
                          is_active: { type: "boolean" }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/leads/duplicates": {
      get: {
        tags: ["Leads"],
        summary: "Проверка дубликата номера",
        description: "Лиды с тем же номером (чужие — без имени клиента) и продавец платформы с этим номером. Предупреждение, сохранение лида не блокируется. Номер короче 7 цифр не проверяется.",
        parameters: [
          { name: "phone", in: "query", required: true, schema: { type: "string" } },
          { name: "country_code", in: "query", required: false, schema: { type: "string", example: "996" } },
          { name: "exclude", in: "query", required: false, schema: { type: "string", format: "uuid" }, description: "Лид, который редактируется (не считать дублем самого себя)" }
        ],
        responses: {
          200: {
            description: "Найденные дубли",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    phone_key: { type: "string", example: "996700123456" },
                    leads: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          lead_id: { type: "string" },
                          visible: { type: "boolean" },
                          client_name: { type: "string", nullable: true },
                          status: { type: "string" },
                          assigned_name: { type: "string", nullable: true },
                          created_at: { type: "string", format: "date-time" }
                        }
                      }
                    },
                    seller: {
                      type: "object",
                      nullable: true,
                      properties: { seller_phone: { type: "string" }, seller_name: { type: "string" }, manager_name: { type: "string", nullable: true }, moderation: { type: "string" } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/leads/{id}/comments": {
      get: {
        tags: ["Leads"],
        summary: "История комментариев лида",
        description: "Комментарии от старых к новым с авторами. history_available = false — миграция 048 не применена (только текущий комментарий). can_comment — может ли текущий сотрудник добавить комментарий.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          200: {
            description: "Лента комментариев",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    comments: { type: "array", items: { $ref: "#/components/schemas/LeadComment" } },
                    history_available: { type: "boolean" },
                    can_comment: { type: "boolean" }
                  }
                }
              }
            }
          },
          403: { description: "Лид вне области видимости" },
          404: { description: "Лид не найден" }
        }
      },
      post: {
        tags: ["Leads"],
        summary: "Добавить комментарий к лиду",
        description: "Комментарий от имени текущего сотрудника; становится последним комментарием лида (leads.comment). Права: leads.comment или leads.edit и лид в области видимости.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["body"], properties: { body: { type: "string", minLength: 1, maxLength: 4000 } } } } }
        },
        responses: {
          201: {
            description: "Комментарий добавлен",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { comment: { $ref: "#/components/schemas/LeadComment" }, history_available: { type: "boolean" } }
                }
              }
            }
          },
          403: { description: "Нет права комментировать этот лид" },
          422: { description: "Пустой или слишком длинный текст" }
        }
      }
    },
    "/api/v1/onboarding": {
      get: {
        tags: ["Profile"],
        summary: "Мое прохождение обучения по модулям",
        description: "available = false — миграция 049 не применена (прогресс хранится только в браузере).",
        responses: {
          200: {
            description: "Прогресс по турам",
            content: { "application/json": { schema: { type: "object", properties: { available: { type: "boolean" }, progress: { type: "array", items: { $ref: "#/components/schemas/OnboardingProgress" } } } } } }
          }
        }
      },
      post: {
        tags: ["Profile"],
        summary: "Отметить начало, завершение или пропуск тура обучения",
        description: "tour_id — id тура из lib/onboarding/tours.ts или «all» (status skipped — обучение отключено целиком, in_progress — включено снова).",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["tour_id", "status", "steps_seen", "total_steps"],
                properties: {
                  tour_id: { type: "string" },
                  status: { type: "string", enum: ["in_progress", "completed", "skipped"] },
                  steps_seen: { type: "integer", minimum: 0 },
                  total_steps: { type: "integer", minimum: 0 },
                  tour_version: { type: "integer", minimum: 1 }
                }
              }
            }
          }
        },
        responses: { 200: { description: "Сохранено (available = false — до миграции 049 не сохраняется)" }, 422: { description: "Неизвестный тур или неверные значения" } }
      }
    },
    "/api/v1/onboarding/report": {
      get: {
        tags: ["Employees"],
        summary: "Прохождение обучения всеми сотрудниками",
        description: "Право employees.training. Строки — активные сотрудники, tours — туры модулей; applicable = false — модуль недоступен роли сотрудника.",
        responses: {
          200: { description: "Отчет по обучению" },
          403: { description: "Нет права employees.training" }
        }
      }
    },
    "/api/v1/leads/scripts": {
      get: {
        tags: ["Leads"],
        summary: "Скрипты продаж и тарифы платформы",
        description: "Шаблоны с правками администратора (миграция 053): стандартные строятся из итоговых тарифов, правки и свои шаблоны — из sales_scripts, тарифы — из sales_tariffs поверх значений по умолчанию. Право leads.scripts. Скрипты в порядке диалога. Подстановки в тексте: {имя} — имя клиента, {менеджер} — имя сотрудника. Поля в квадратных скобках заполняются перед отправкой; тип поля задает форму выбора: [дата:Подпись], [время:Подпись], [интервал:Подпись], [дата-время:Подпись], [выбор:Подпись|вариант|вариант], [Подпись] — текст (lib/sales/fields.ts).",
        parameters: [
          { name: "stage", in: "query", required: false, schema: { type: "string", enum: ["Все", "Открыт", "Обработан", "Назначен", "Подписан"] } },
          { name: "category", in: "query", required: false, schema: { type: "string", enum: ["Знакомство", "О платформе", "Тарифы", "Квалификация", "Возражения", "Встреча", "Оплата и запуск"] } },
          { name: "include_hidden", in: "query", required: false, schema: { type: "string", enum: ["1"] }, description: "Со скрытыми шаблонами — только при праве leads.scripts_manage" }
        ],
        responses: {
          200: {
            description: "Скрипты, разделы, этапы и тарифы",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    scripts: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          id: { type: "string" },
                          category: { type: "string" },
                          stage: { type: "string" },
                          title: { type: "string" },
                          text: { type: "string" },
                          tags: { type: "array", items: { type: "string" } },
                          source: { type: "string", enum: ["default", "edited", "custom"], description: "Стандартный, измененный администратором или свой" },
                          is_active: { type: "boolean" },
                          updated_at: { type: "string", format: "date-time", nullable: true }
                        }
                      }
                    },
                    categories: { type: "array", items: { type: "string" } },
                    stages: { type: "array", items: { type: "string" } },
                    tariffs: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          id: { type: "string", enum: ["basic", "premium", "business"] },
                          name: { type: "string" },
                          price: { type: "number", description: "Сом за periodDays" },
                          periodDays: { type: "integer" },
                          points: { type: "integer" },
                          employees: { type: "integer" },
                          messages: { type: "integer", nullable: true, description: "Лимит отправки сообщений в месяц" },
                          modules: { type: "array", items: { type: "string" } },
                          features: { type: "array", items: { type: "string" } },
                          edited: { type: "boolean" }
                        }
                      }
                    },
                    storage_ready: { type: "boolean", description: "false — миграция 053 не применена, правки недоступны" },
                    can_manage: { type: "boolean", description: "Есть право leads.scripts_manage" }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["Leads"],
        summary: "Новый свой шаблон скрипта",
        description: "Право leads.scripts_manage. Шаблон получает id «custom-…» и встает в конец раздела.",
        requestBody: { required: true, content: { "application/json": { schema: {
                      type: "object",
                      required: ["category", "title", "body"],
                      properties: {
                        category: { type: "string", enum: ["Знакомство", "О платформе", "Тарифы", "Квалификация", "Возражения", "Встреча", "Оплата и запуск"] },
                        stage: { type: "string", enum: ["Открыт", "Обработан", "Назначен", "Подписан"], default: "Открыт" },
                        title: { type: "string", minLength: 2, maxLength: 200 },
                        body: { type: "string", minLength: 5, maxLength: 4000, description: "Текст с подстановками {имя}, {менеджер} и полями [тип:Подпись]" },
                        tags: { oneOf: [{ type: "array", items: { type: "string" } }, { type: "string", description: "Через запятую" }] },
                        is_active: { type: "boolean", default: true, description: "false — шаблон скрыт от сотрудников" }
                      }
                    } } } },
        responses: { 201: { description: "Создан: { id }" }, 503: { description: "Миграция 053 не применена" } }
      }
    },
    "/api/v1/leads/scripts/{id}": {
      patch: {
        tags: ["Leads"],
        summary: "Сохранить шаблон скрипта",
        description: "Право leads.scripts_manage. Стандартный шаблон сохраняется правкой с тем же id, свой — по id.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[a-z0-9-]{2,80}$" } }],
        requestBody: { required: true, content: { "application/json": { schema: {
                      type: "object",
                      required: ["category", "title", "body"],
                      properties: {
                        category: { type: "string", enum: ["Знакомство", "О платформе", "Тарифы", "Квалификация", "Возражения", "Встреча", "Оплата и запуск"] },
                        stage: { type: "string", enum: ["Открыт", "Обработан", "Назначен", "Подписан"], default: "Открыт" },
                        title: { type: "string", minLength: 2, maxLength: 200 },
                        body: { type: "string", minLength: 5, maxLength: 4000, description: "Текст с подстановками {имя}, {менеджер} и полями [тип:Подпись]" },
                        tags: { oneOf: [{ type: "array", items: { type: "string" } }, { type: "string", description: "Через запятую" }] },
                        is_active: { type: "boolean", default: true, description: "false — шаблон скрыт от сотрудников" }
                      }
                    } } } },
        responses: { 200: { description: "Сохранен" }, 404: { description: "Свой шаблон не найден" } }
      },
      delete: {
        tags: ["Leads"],
        summary: "Вернуть стандартный шаблон или удалить свой",
        description: "Право leads.scripts_manage.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Готово" } }
      }
    },
    "/api/v1/leads/scripts/tariffs/{id}": {
      put: {
        tags: ["Leads"],
        summary: "Параметры тарифа для скриптов и шпаргалки",
        description: "Право leads.scripts_manage. Стандартные шаблоны о тарифах пересобираются из этих значений; измененные вручную остаются как есть.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", enum: ["basic", "premium", "business"] } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "price", "period_days", "points", "employees"],
                properties: {
                  name: { type: "string", maxLength: 60 },
                  price: { type: "number", minimum: 0 },
                  period_days: { type: "integer", minimum: 1, maximum: 366 },
                  points: { type: "integer", minimum: 1 },
                  employees: { type: "integer", minimum: 1 },
                  messages_per_month: { type: "integer", nullable: true, minimum: 0, description: "Лимит отправки сообщений в месяц; null — не упоминать" },
                  modules: { type: "array", items: { type: "string" } },
                  features: { type: "array", items: { type: "string" } }
                }
              }
            }
          }
        },
        responses: { 200: { description: "Сохранен" } }
      },
      delete: {
        tags: ["Leads"],
        summary: "Вернуть тариф к значениям по умолчанию",
        description: "Право leads.scripts_manage.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", enum: ["basic", "premium", "business"] } }],
        responses: { 200: { description: "Готово" } }
      }
    },

    // 4. SELLERS
    "/api/v1/sellers": {
      get: {
        tags: ["Sellers"],
        summary: "Страница реестра продавцов: поиск, фильтры и сортировка на сервере",
        description: "Серверный режим таблицы (миграция 070, представление crm_sellers_registry). Право sellers.menu; без sellers.view_all — свои продавцы и свободные прошедшие модерацию. Неизвестные поля сортировки и фильтров пропускаются. Страница за концом списка — пустой items и общий total.",
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", default: 1, minimum: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 50, minimum: 1, maximum: 500 } },
          { name: "search", in: "query", schema: { type: "string", maxLength: 200 }, description: "Подстрока в имени, магазине, номере, тарифах, имени консультанта или привязанного лида; номер — в любой записи (+996…, 0…, без кода)" },
          { name: "tab", in: "query", schema: { type: "string", enum: ["all", "my", "unassigned"], default: "all" }, description: "Вкладка: все, мои (консультант — сотрудник), без консультанта" },
          { name: "orgs", in: "query", schema: { type: "string", enum: ["approved", "others"], default: "approved" }, description: "Группа «Организации»: прошедшие модерацию или другие (на модерации, отклоненные, заблокированные)" },
          { name: "active", in: "query", schema: { type: "string", enum: ["all", "true", "false"], default: "all" } },
          { name: "manager", in: "query", schema: { type: "string" }, description: "all, my, unassigned или идентификатор консультанта" },
          { name: "subscription", in: "query", schema: { type: "string", enum: ["all", "active", "inactive", "unknown"], default: "all" }, description: "Подписка организации в Sotka" },
          { name: "phone", in: "query", schema: { type: "string" }, description: "Один продавец по номеру-ключу (+996XXXXXXXXX) в области сотрудника, без вкладок и фильтров; facets — null" },
          { name: "sort", in: "query", schema: { type: "string", example: "registered_at:desc,seller_name:asc" }, description: "Уровни сортировки «поле:asc|desc» через запятую (до 4): seller_name, subscription_state, hq_tariff, store, seller_phone, balance, hq_topups_total, hq_charges_total, plan_name, moderation, is_active, outlets_count, employees_count, registered_at, organization_seq, manager_id (по имени), connection_confirmation, linked_lead_status (порядок воронки). Пустые значения — в конце. По умолчанию — registered_at:desc, organization_seq:desc" },
          { name: "filters", in: "query", schema: { type: "string", example: '{"is_active":{"selectedValues":["true"]},"balance":{"rangeMin":"100"}}' }, description: "JSON: ключ колонки → { search, selectedValues ('' — не указано), rangeMin, rangeMax }. Колонки — как в sort" }
        ],
        responses: {
          200: {
            description: "Страница продавцов",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: { type: "array", items: { $ref: "#/components/schemas/SellerItem" } },
                    total: { type: "integer", description: "Всего продавцов в отборе" },
                    page: { type: "integer" },
                    limit: { type: "integer" },
                    facets: {
                      type: "object",
                      nullable: true,
                      description: "Счетчики по всему отбору (crm_seller_registry_facets); null — не посчитались",
                      properties: {
                        approved: { type: "integer", description: "Прошедшие модерацию в области сотрудника" },
                        others: { type: "integer", description: "Не прошедшие модерацию в области сотрудника" },
                        tab_all: { type: "integer" },
                        tab_my: { type: "integer" },
                        tab_unassigned: { type: "integer" },
                        subscription_active: { type: "integer" },
                        subscription_inactive: { type: "integer" },
                        subscription_unknown: { type: "integer" },
                        hq_tariffs: { type: "array", items: { type: "string" }, description: "Варианты фильтра «Тариф подписки»" },
                        plan_names: { type: "array", items: { type: "string" }, description: "Варианты фильтра «Тариф»" },
                        hq_stale: { type: "boolean", description: "Есть устаревшие итоги транзакций или непроверенная подписка" }
                      }
                    },
                    sync: {
                      type: "object",
                      nullable: true,
                      description: "Когда данные обновлены из Sotka; null — узнать не удалось или запрошен один продавец (phone)",
                      properties: {
                        synced_at: { type: "string", format: "date-time", nullable: true, description: "Реестр Sotka последний раз пройден до конца" },
                        progress: {
                          type: "object",
                          nullable: true,
                          description: "Незаконченный проход реестра",
                          properties: { passed: { type: "integer" }, total: { type: "integer" } }
                        },
                        failed: { type: "boolean", description: "Последний запуск не смог сохранить данные" }
                      }
                    }
                  }
                }
              }
            }
          },
          400: { description: "Неверный идентификатор консультанта", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
          403: { description: "Нет права sellers.menu" }
        }
      },
      post: {
        tags: ["Sellers"],
        summary: "Ручное добавление продавца в реестр",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/SellerCreatePayload" } } }
        },
        responses: {
          201: { description: "Продавец создан", content: { "application/json": { schema: { $ref: "#/components/schemas/SellerItem" } } } }
        }
      }
    },
    "/api/v1/sellers/{id}": {
      get: {
        tags: ["Sellers"],
        summary: "Карточка продавца по телефону или organization_id",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          200: { description: "Данные продавца", content: { "application/json": { schema: { $ref: "#/components/schemas/SellerItem" } } } },
          404: { description: "Продавец не найден" }
        }
      },
      patch: {
        tags: ["Sellers"],
        summary: "Обновление продавца и назначение консультанта",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/SellerUpdatePayload" } } }
        },
        responses: {
          200: { description: "Продавец обновлен", content: { "application/json": { schema: { $ref: "#/components/schemas/SellerItem" } } } }
        }
      },
      delete: {
        tags: ["Sellers"],
        summary: "Удаление продавца (Admin/Supervisor)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          200: { description: "Продавец удален" }
        }
      }
    },
    "/api/v1/sellers/available-leads-check": {
      get: {
        tags: ["Sellers"],
        summary: "Проверка наличия свободных лидов для связывания",
        description: "Определяет, отображать ли кнопку 'Связать с лидом' в карточках продавцов.",
        responses: {
          200: {
            description: "Результат проверки",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    has_available_leads: { type: "boolean" },
                    available_count: { type: "integer" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/sellers/{id}/link-lead": {
      post: {
        tags: ["Sellers"],
        summary: "Связывание продавца с выбранным лидом со стороны продавца",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["lead_id"],
                properties: { lead_id: { type: "string", format: "uuid" } }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Связка создана",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean" },
                    connection_fee_amount: { type: "number" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/sellers/sync": {
      post: {
        tags: ["Sellers"],
        summary: "Запуск API-синхронизации с api.sotka.kg (Только Admin)",
        description: "Пакетная выгрузка продавцов из Sotka HQ с сохранением локально назначенных менеджеров (manager_id).",
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  offset: { type: "integer", default: 0 },
                  limit: { type: "integer", default: 50 }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Синхронизация завершена",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    synced_count: { type: "integer" },
                    total_available: { type: "integer" },
                    duration_ms: { type: "number" }
                  }
                }
              }
            }
          },
          403: { description: "Синхронизация доступна исключительно роли Admin" }
        }
      }
    },

    // 5. CONNECTIONS
    "/api/v1/connections": {
      get: {
        tags: ["Connections"],
        summary: "Реестр подключений и клиентского сопровождения",
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "pageSize", in: "query", schema: { type: "integer", default: 50 } },
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "accrualMonth", in: "query", schema: { type: "string", example: "2026-09" } },
          { name: "clientStatus", in: "query", schema: { type: "string", enum: ["all", "новый", "подключен", "сопровождение", "готов", "отменен"] } }
        ],
        responses: {
          200: {
            description: "Список подключений",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: { type: "array", items: { $ref: "#/components/schemas/ConnectionItem" } },
                    total: { type: "integer" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/connections/{id}": {
      patch: {
        tags: ["Connections"],
        summary: "Статус клиента и срок сопровождения (connections.edit)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  client_status: { type: "string", enum: ["новый", "подключен", "сопровождение", "готов", "отменен"] },
                  maintenance_months_total: { type: "integer", minimum: 1, maximum: 24 }
                }
              }
            }
          }
        },
        responses: { 200: { description: "Подключение обновлено" }, 422: { description: "Недопустимое значение или поле, которое нельзя изменить" } }
      },
      delete: {
        tags: ["Connections"],
        summary: "Удаление подключения",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { 200: { description: "Подключение удалено" } }
      }
    },
    "/api/v1/connections/accrue-all": {
      post: {
        tags: ["Connections"],
        summary: "Пакетное начисление бонусов подключений и сопровождения",
        description: "Проверяет все активные подключения и формирует недостающие начисления за подключения и сопровождение за указанный месяц.",
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  month: { type: "string", example: "2026-09" }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Бонусы успешно начислены",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean" },
                    settlement_month: { type: "string" },
                    connection_bonuses_created: { type: "integer" },
                    maintenance_bonuses_created: { type: "integer" },
                    total_created: { type: "integer" },
                    message: { type: "string" }
                  }
                }
              }
            }
          }
        }
      }
    },

    // 6. PAYOUTS
    "/api/v1/payouts": {
      get: {
        tags: ["Payouts"],
        summary: "Реестр выплат и удержаний сотрудникам",
        description: "Возвращает реестр выплат. Для ролей admin и supervisor доступны все записи и фильтр по любому userId. Для ролей smm и consultant возвращаются исключительно персональные выплаты со статусом paid.",
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "pageSize", in: "query", schema: { type: "integer", default: 50 } },
          { name: "accrualMonth", in: "query", schema: { type: "string" } },
          { name: "category", in: "query", schema: { type: "string", enum: ["all", "выплата зп", "аванс", "бонус", "прочие начисления", "удержание"] } },
          { name: "userId", in: "query", description: "Идентификатор сотрудника (только для admin/supervisor)", schema: { type: "string", format: "uuid" } }
        ],
        responses: {
          200: {
            description: "Список транзакций выплат",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: { type: "array", items: { $ref: "#/components/schemas/PayoutItem" } },
                    total: { type: "integer" }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["Payouts"],
        summary: "Регистрация новой выплаты / удержания",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/PayoutCreatePayload" } } }
        },
        responses: { 201: { description: "Выплата создана" } }
      }
    },
    "/api/v1/payouts/payroll-sheet": {
      get: {
        tags: ["Payouts"],
        summary: "Расчётный лист сотрудника (Payslip)",
        description: "Возвращает сводный финансовый баланс за расчетный месяц с детализацией начислений, удержаний и выплат.",
        parameters: [
          { name: "employeeId", in: "query", schema: { type: "string", format: "uuid" } },
          { name: "month", in: "query", schema: { type: "string", example: "2026-09" } }
        ],
        responses: {
          200: {
            description: "Расчётный лист сотрудника",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    employee_id: { type: "string", format: "uuid" },
                    settlement_month: { type: "string" },
                    opening_balance: { type: "number" },
                    total_accrued: { type: "number" },
                    total_deductions: { type: "number" },
                    total_paid: { type: "number" },
                    closing_balance: { type: "number" },
                    accruals: { type: "array", items: { type: "object" } },
                    deductions_and_advances: { type: "array", items: { type: "object" } },
                    payouts: { type: "array", items: { type: "object" } }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/payouts/{id}": {
      patch: {
        tags: ["Payouts"],
        summary: "Правка операции ЗП (payouts.edit; статус — payouts.status)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  amount: { type: "number", minimum: 0, exclusiveMinimum: true },
                  settlement_month: { type: "string", example: "2026-12" },
                  actual_date: { type: "string", format: "date" },
                  note: { type: "string", nullable: true, maxLength: 1000 },
                  status: { type: "string", enum: ["pending", "completed", "paid"] }
                }
              }
            }
          }
        },
        responses: {
          200: { description: "Операция обновлена" },
          409: { description: "Начисление выплачено, уже есть за этот месяц или нарушен порядок начислений" },
          422: { description: "Недопустимое значение или поле, которое нельзя изменить" }
        }
      },
      delete: {
        tags: ["Payouts"],
        summary: "Удаление выплаты",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { 200: { description: "Выплата удалена" } }
      }
    },

    // 7. EMPLOYEES
    "/api/v1/employees": {
      get: {
        tags: ["Employees"],
        summary: "Список сотрудников CRM (Только Admin)",
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "pageSize", in: "query", schema: { type: "integer", default: 50 } },
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "role", in: "query", schema: { type: "string", enum: ["all", "admin", "consultant", "smm", "supervisor"] } },
          { name: "isActive", in: "query", schema: { type: "string", enum: ["all", "true", "false"] } }
        ],
        responses: {
          200: {
            description: "Реестр сотрудников",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: { type: "array", items: { $ref: "#/components/schemas/EmployeeProfile" } },
                    total: { type: "integer" }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["Employees"],
        summary: "Создание учетной записи нового сотрудника",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/EmployeeCreatePayload" } } }
        },
        responses: { 201: { description: "Сотрудник создан" } }
      }
    },
    "/api/v1/employees/{id}": {
      patch: {
        tags: ["Employees"],
        summary: "Редактирование профиля сотрудника, роли и статуса активности",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/EmployeeUpdatePayload" } } }
        },
        responses: { 200: { description: "Профиль сотрудника обновлен" } }
      },
      delete: {
        tags: ["Employees"],
        summary: "Блокировка / деактивация сотрудника",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { 200: { description: "Сотрудник деактивирован" } }
      }
    },
    "/api/v1/employees/{id}/color": {
      patch: {
        tags: ["Employees"],
        summary: "Обновление персонального идентификационного цвета сотрудника",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["color"],
                properties: { color: { type: "string", example: "#3B82F6" } }
              }
            }
          }
        },
        responses: { 200: { description: "Цвет обновлен" } }
      }
    },

    // 8. RATES
    "/api/v1/rates": {
      get: {
        tags: ["Rates"],
        summary: "Список индивидуальных процентных ставок сотрудников",
        parameters: [{ name: "userId", in: "query", schema: { type: "string", format: "uuid" } }],
        responses: { 200: { description: "Список ставок" } }
      },
      post: {
        tags: ["Rates"],
        summary: "Назначение / обновление ставки на расчетный месяц",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["user_id", "connection_percent", "maintenance_percent", "effective_from"],
                properties: {
                  user_id: { type: "string", format: "uuid" },
                  connection_percent: { type: "number", example: 30 },
                  maintenance_percent: { type: "number", example: 10 },
                  effective_from: { type: "string", example: "2026-09" }
                }
              }
            }
          }
        },
        responses: { 201: { description: "Ставка зафиксирована" } }
      }
    },
    "/api/v1/rates/{id}": {
      patch: {
        tags: ["Rates"],
        summary: "Изменение параметров ставки",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
        responses: { 200: { description: "Ставка обновлена" } }
      },
      delete: {
        tags: ["Rates"],
        summary: "Удаление периода ставки",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { 200: { description: "Период ставки удален" } }
      }
    },

    // 9. PLANS
    "/api/v1/plans": {
      get: {
        tags: ["Plans"],
        summary: "Каталог тарифных планов Sotka",
        responses: { 200: { description: "Список тарифов" } }
      },
      post: {
        tags: ["Plans"],
        summary: "Добавление нового тарифа в каталог",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["plan_id", "plan_name", "price"],
                properties: {
                  plan_id: { type: "string", example: "standard" },
                  plan_name: { type: "string", example: "Стандартный" },
                  price: { type: "number", example: 2500 },
                  description: { type: "string" },
                  is_active: { type: "boolean", default: true }
                }
              }
            }
          }
        },
        responses: { 201: { description: "Тариф создан" } }
      }
    },
    "/api/v1/plans/{id}": {
      patch: {
        tags: ["Plans"],
        summary: "Обновление тарифа с автоматической фиксацией аудита цен",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
        responses: { 200: { description: "Тариф обновлен" } }
      },
      delete: {
        tags: ["Plans"],
        summary: "Удаление тарифа (если нет привязанных продавцов)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Тариф удален" } }
      }
    },

    // 10. ANALYTICS
    "/api/v1/analytics/summary": {
      get: {
        tags: ["Analytics"],
        summary: "Сводные финансовые и операционные показатели",
        parameters: [
          { name: "startDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "endDate", in: "query", schema: { type: "string", format: "date" } }
        ],
        responses: { 200: { description: "Сводные аналитические показатели" } }
      }
    },
    "/api/v1/analytics/funnel": {
      get: {
        tags: ["Analytics"],
        summary: "Глубокая конверсионная аналитика воронки лидов",
        responses: { 200: { description: "Метрики конверсии воронки" } }
      }
    },
    "/api/v1/analytics/employees": {
      get: {
        tags: ["Analytics"],
        summary: "Разрез по консультантам за период",
        description: "Право analytics.employees. По каждому активному консультанту: назначенные лиды, созданные в периоде (всего, подписано, конверсия), и подключения, подтвержденные в периоде (участник получает подключение целиком). Даты включительно, по Бишкеку; без дат — за все время.",
        parameters: [
          { name: "startDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "endDate", in: "query", schema: { type: "string", format: "date" } }
        ],
        responses: {
          200: { description: "{ leaderboard: [{ employee_id, name, role, color, total_leads, signed_leads, conversion_rate, connections }], period: { start_date, end_date } }" },
          400: { description: "Неверный период" }
        }
      }
    },
    "/api/v1/analytics/status-dynamics": {
      get: {
        tags: ["Analytics"],
        summary: "Динамика смен статуса лидов: день × сотрудник × новый статус",
        description: "Право analytics.menu; с analytics.view_all — все сотрудники, без него — только свои смены. Источник — журнал изменений лидов (миграция 071): каждый перевод лида в статус, создание — переход в начальный статус. День — по Бишкеку. Даты включительно; без дат — за все время.",
        parameters: [
          { name: "startDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "endDate", in: "query", schema: { type: "string", format: "date" } }
        ],
        responses: {
          200: { description: "{ cells: [{ day, actor_id, status, count }], actors: [{ actor_id, leads, created }], employees: [{ user_id, name, color, is_active }], leads_total, journal_start, scope: 'all' | 'own', me, period: { start_date, end_date } }" },
          400: { description: "Неверный период" }
        }
      }
    },
    "/api/v1/analytics/status-dynamics/leads": {
      get: {
        tags: ["Analytics"],
        summary: "Лиды, статусы которых сотрудник менял за период, с его переходами",
        description: "Права analytics.menu и leads.menu; чужой сотрудник — только с analytics.view_all. status — только лиды, переведенные сотрудником в этот статус. Без leads.view_all — только лиды, где смотрящий ответственный или автор (restricted: true). Новые сверху по последнему переходу.",
        parameters: [
          { name: "employee", in: "query", required: true, schema: { type: "string", format: "uuid" } },
          { name: "startDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "endDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "status", in: "query", schema: { type: "string" } },
          { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } }
        ],
        responses: {
          200: { description: "{ items: [{ lead_id, client_name, phone, country_code, status, assigned_to, last_at, changes: [{ at, from, to, created }] }], total, page, limit, restricted }" },
          400: { description: "Неверный сотрудник, статус или период" },
          403: { description: "Нет доступа к лидам или к показателям других сотрудников" }
        }
      }
    },
    "/api/v1/analytics/export": {
      post: {
        tags: ["Analytics"],
        summary: "Выгрузка лидов периода в CSV для Excel",
        description: "Право analytics.export. Лиды, созданные в периоде: ID, клиент, телефон, статус, ответственный, причина отмены, дата создания, продавец. Без leads.view_all — только свои. Разделитель «;», кодировка UTF-8 с BOM.",
        parameters: [
          { name: "startDate", in: "query", schema: { type: "string", format: "date" } },
          { name: "endDate", in: "query", schema: { type: "string", format: "date" } }
        ],
        responses: {
          200: { description: "Файл CSV", content: { "text/csv": { schema: { type: "string" } } } },
          400: { description: "Неверный период" }
        }
      }
    },

    // 11. PROFILE
    "/api/v1/profile": {
      get: {
        tags: ["Profile"],
        summary: "Профиль авторизованного пользователя и персональный KPI",
        responses: { 200: { description: "Карточка профиля" } }
      }
    },
    "/api/v1/profile/change-password": {
      post: {
        tags: ["Profile"],
        summary: "Смена пароля пользователя",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["newPassword"],
                properties: {
                  newPassword: { type: "string", minLength: 6 }
                }
              }
            }
          }
        },
        responses: { 200: { description: "Пароль успешно изменен" } }
      }
    },
    "/api/v1/profile/preferences": {
      patch: {
        tags: ["Profile"],
        summary: "Обновление персональных предпочтений интерфейса (тема, компактность)",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
        responses: { 200: { description: "Настройки сохранены" } }
      }
    },
    "/api/v1/profile/permissions": {
      get: {
        tags: ["Profile"],
        summary: "Матрица разрешений и прав доступа пользователя",
        responses: { 200: { description: "Права доступа" } }
      }
    },

    // 12. SYNC GATEWAY & SOTKA HQ (Preserved)
    "/api/sync/sotka": {
      get: {
        tags: ["Sync Gateway"],
        summary: "Проверка статуса шлюза синхронизации",
        responses: {
          200: {
            description: "Шлюз синхронизации активен",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: "ok" },
                    timestamp: { type: "string", format: "date-time" }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["Sync Gateway"],
        summary: "Вебхук синхронизации данных из Sotka",
        parameters: [
          {
            name: "x-api-key",
            in: "header",
            required: true,
            schema: { type: "string" }
          }
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/SyncWebhookPayload" } } }
        },
        responses: {
          200: { description: "Событие обработано" },
          429: {
            description: "Превышен лимит входящих вебхуков (максимум 30 запросов в минуту)",
            headers: {
              "Retry-After": { "$ref": "#/components/headers/Retry-After" },
              "X-RateLimit-Limit": { "$ref": "#/components/headers/X-RateLimit-Limit" },
              "X-RateLimit-Remaining": { "$ref": "#/components/headers/X-RateLimit-Remaining" },
              "X-RateLimit-Reset": { "$ref": "#/components/headers/X-RateLimit-Reset" },
              "Server-Timing": { "$ref": "#/components/headers/Server-Timing" }
            },
            content: { "application/json": { schema: { $ref: "#/components/schemas/RateLimitErrorResponse" } } }
          }
        }
      }
    },
    "/api/private/v1/admin/sellers-overview/": {
      get: {
        tags: ["Sotka HQ Sellers"],
        summary: "Обзор реестра продавцов Sotka HQ",
        parameters: [
          { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
          { name: "limit", in: "query", schema: { type: "integer", default: 50, maximum: 200 } },
          { name: "moderation_status", in: "query", schema: { type: "string", enum: ["pending", "approved", "rejected", "blocked"] } }
        ],
        responses: {
          200: {
            description: "Список продавцов успешно получен",
            content: { "application/json": { schema: { $ref: "#/components/schemas/SellersOverviewResponse" } } }
          }
        }
      }
    },
    "/api/private/v1/admin/sellers-overview/{organization_id}/": {
      get: {
        tags: ["Sotka HQ Sellers"],
        summary: "Детальная карточка продавца Sotka HQ",
        parameters: [
          { name: "organization_id", in: "path", required: true, schema: { type: "integer" } }
        ],
        responses: {
          200: {
            description: "Детальные данные продавца",
            content: { "application/json": { schema: { $ref: "#/components/schemas/SellerDetailResponse" } } }
          }
        }
      }
    }
  },
  components: {
    headers: {
      "Server-Timing": {
        description: "Метрики задержки обработки запроса сервером (W3C Server-Timing)",
        schema: { type: "string", example: "app;dur=45.2;desc=\"Application Processing\", total;dur=48.6" }
      },
      "X-RateLimit-Limit": {
        description: "Максимальное количество разрешенных запросов в текущем окне",
        schema: { type: "integer", example: 5 }
      },
      "X-RateLimit-Remaining": {
        description: "Оставшееся количество разрешенных запросов в окне",
        schema: { type: "integer", example: 0 }
      },
      "X-RateLimit-Reset": {
        description: "Unix-метка времени (в секундах), когда окно лимита будет сброшено",
        schema: { type: "integer", example: 1790510400 }
      },
      "Retry-After": {
        description: "Количество секунд, которые клиенту необходимо подождать перед повторным запросом",
        schema: { type: "integer", example: 60 }
      }
    },
    schemas: {
      LeadComment: {
        type: "object",
        properties: {
          comment_id: { type: "string" },
          lead_id: { type: "string", format: "uuid" },
          body: { type: "string" },
          created_at: { type: "string", format: "date-time" },
          is_legacy: { type: "boolean", description: "Перенесен из прежнего поля «Комментарий» (автор неизвестен)" },
          author: {
            type: "object",
            nullable: true,
            properties: { user_id: { type: "string" }, full_name: { type: "string" }, color: { type: "string", nullable: true } }
          }
        }
      },
      OnboardingProgress: {
        type: "object",
        properties: {
          tour_id: { type: "string" },
          status: { type: "string", enum: ["in_progress", "completed", "skipped"] },
          steps_seen: { type: "integer" },
          total_steps: { type: "integer" },
          tour_version: { type: "integer" },
          started_at: { type: "string", format: "date-time" },
          finished_at: { type: "string", format: "date-time", nullable: true },
          updated_at: { type: "string", format: "date-time" }
        }
      },
      RateLimitErrorResponse: {
        type: "object",
        properties: {
          error: { type: "string", example: "Слишком много запросов. Пожалуйста, подождите перед повторной попыткой." },
          code: { type: "string", example: "RATE_LIMIT_EXCEEDED" },
          retry_after: { type: "integer", example: 60 }
        }
      },
      ErrorResponse: {
        type: "object",
        properties: {
          detail: { type: "string", example: "Unauthorized or invalid payload" },
          error: { type: "string", example: "FORBIDDEN" },
          code: { type: "string", example: "ACCESS_DENIED" }
        }
      },
      SyncWebhookPayload: {
        type: "object",
        required: ["event", "data"],
        properties: {
          event: { type: "string", enum: ["seller.created", "seller.updated", "lead.assigned", "moderation.changed"], example: "seller.updated" },
          data: {
            type: "object",
            properties: {
              organization_id: { type: "integer", example: 451 },
              status: { type: "string", example: "approved" },
              comment: { type: "string", example: "Документы подтверждены" }
            }
          }
        }
      },
      LeadItem: {
        type: "object",
        properties: {
          lead_id: { type: "string", format: "uuid" },
          client_name: { type: "string", example: "Магазин 'Океан'" },
          phone: { type: "string", example: "700123456" },
          country_code: { type: "string", example: "996" },
          status: { type: "string", enum: ["Открыт", "Нет ответа", "Обработан", "Назначен", "Встреча", "Перезвонить", "Отложен", "Пробный период", "Подписан", "Отмена"] },
          instagram: { type: "string", nullable: true },
          comment: { type: "string", nullable: true },
          created_by: { type: "string", format: "uuid" },
          assigned_to: { type: "string", nullable: true, format: "uuid" },
          seller_phone: { type: "string", nullable: true },
          linked_at: { type: "string", format: "date-time", nullable: true },
          trial_until: { type: "string", format: "date-time", nullable: true, description: "Окончание пробного периода (статус «Пробный период»)" },
          postponed_until: { type: "string", format: "date-time", nullable: true, description: "Когда вернуться к клиенту (статус «Отложен»)" },
          point_name: { type: "string", nullable: true, maxLength: 200, description: "Название точки (052)" },
          owner_name: { type: "string", nullable: true, maxLength: 150, description: "Имя владельца (052)" },
          address: { type: "string", nullable: true, maxLength: 300, description: "Адрес точки (052)" },
          preferred_plan_id: { type: "string", nullable: true, maxLength: 50, description: "Желаемый тариф — plan_id из справочника plans (052)", example: "PLN-PREM" },
          created_at: { type: "string", format: "date-time" },
          updated_at: { type: "string", format: "date-time" }
        }
      },
      LeadCreatePayload: {
        type: "object",
        required: ["phone"],
        properties: {
          client_name: { type: "string", nullable: true, maxLength: 255, description: "Необязательно: пустое или не переданное — «Без имени»; иначе не короче 2 символов", example: "Магазин 'Олимп'" },
          phone: { type: "string", minLength: 6, example: "555123456" },
          country_code: { type: "string", default: "996" },
          instagram: { type: "string" },
          comment: { type: "string" },
          point_name: { type: "string", nullable: true, maxLength: 200, description: "Название точки (052)" },
          owner_name: { type: "string", nullable: true, maxLength: 150, description: "Имя владельца (052)" },
          address: { type: "string", nullable: true, maxLength: 300, description: "Адрес точки (052)" },
          preferred_plan_id: { type: "string", nullable: true, maxLength: 50, description: "Желаемый тариф — plan_id из справочника plans (052)", example: "PLN-PREM" },
          assigned_to: { type: "string", format: "uuid", nullable: true }
        }
      },
      LeadUpdatePayload: {
        type: "object",
        properties: {
          client_name: { type: "string", nullable: true, maxLength: 255, description: "Пустое — «Без имени»" },
          phone: { type: "string" },
          country_code: { type: "string" },
          instagram: { type: "string" },
          comment: { type: "string" },
          assigned_to: { type: "string", format: "uuid", nullable: true },
          status: { type: "string", enum: ["Открыт", "Нет ответа", "Обработан", "Назначен", "Встреча", "Перезвонить", "Отложен", "Пробный период", "Подписан", "Отмена"] }
        }
      },
      SellerItem: {
        type: "object",
        properties: {
          seller_phone: { type: "string", example: "996555123456" },
          seller_name: { type: "string", example: "Улан Бакиров" },
          store: { type: "string", example: "TechStore" },
          balance: { type: "number", example: 12500 },
          plan_name: { type: "string", example: "Стандарт" },
          moderation: { type: "string", enum: ["pending", "approved", "rejected", "blocked"] },
          is_active: { type: "boolean" },
          manager_id: { type: "string", nullable: true, format: "uuid" },
          outlets_count: { type: "integer", example: 2 },
          employees_count: { type: "integer", example: 5 }
        }
      },
      SellerCreatePayload: {
        type: "object",
        required: ["seller_phone"],
        properties: {
          seller_phone: { type: "string", example: "996700112233" },
          seller_name: { type: "string" },
          store: { type: "string" },
          balance: { type: "number", default: 0 },
          plan_id: { type: "string" },
          moderation: { type: "string", default: "pending" },
          manager_id: { type: "string", format: "uuid", nullable: true }
        }
      },
      SellerUpdatePayload: {
        type: "object",
        properties: {
          seller_name: { type: "string" },
          store: { type: "string" },
          plan_id: { type: "string" },
          moderation: { type: "string" },
          is_active: { type: "boolean" },
          manager_id: { type: "string", format: "uuid", nullable: true }
        }
      },
      ConnectionItem: {
        type: "object",
        properties: {
          connection_id: { type: "string", format: "uuid" },
          seller_phone: { type: "string" },
          seller_name: { type: "string" },
          store: { type: "string" },
          client_status: { type: "string", enum: ["новый", "подключен", "сопровождение", "приостановлен", "расторгнут"] },
          manager_id: { type: "string", format: "uuid" },
          plan_id: { type: "string", nullable: true },
          plan_price: { type: "number" },
          connection_fee_percent: { type: "number" },
          connection_fee_amount: { type: "number" },
          accrual_month: { type: "string", example: "2026-09" }
        }
      },
      PayoutItem: {
        type: "object",
        properties: {
          payout_id: { type: "string", format: "uuid" },
          user_id: { type: "string", format: "uuid" },
          employee_id: { type: "string", format: "uuid", nullable: true },
          accrual_month: { type: "string" },
          settlement_month: { type: "string" },
          payout_date: { type: "string", format: "date" },
          actual_date: { type: "string", format: "date" },
          amount: { type: "number" },
          operation_sign: { type: "string", enum: ["+", "-"] },
          operation_type: { type: "string", enum: ["accrual_connection", "accrual_maintenance", "salary_base", "bonus_other", "deduction", "fine", "payout", "advance"] },
          payout_category: { type: "string", enum: ["выплата зп", "аванс", "бонус", "прочие начисления", "удержание"] },
          payment_method: { type: "string", nullable: true },
          status: { type: "string", enum: ["pending", "paid", "cancelled"] },
          comment: { type: "string", nullable: true }
        }
      },
      PayoutCreatePayload: {
        type: "object",
        required: ["user_id", "amount"],
        properties: {
          user_id: { type: "string", format: "uuid" },
          employee_id: { type: "string", format: "uuid" },
          accrual_month: { type: "string", example: "2026-09" },
          settlement_month: { type: "string", example: "2026-09" },
          payout_date: { type: "string", format: "date", example: "2026-09-27" },
          actual_date: { type: "string", format: "date", example: "2026-09-27" },
          amount: { type: "number", example: 15000 },
          operation_sign: { type: "string", enum: ["+", "-"] },
          operation_type: { type: "string", enum: ["accrual_connection", "accrual_maintenance", "salary_base", "bonus_other", "deduction", "fine", "payout", "advance"], default: "payout" },
          payout_category: { type: "string", enum: ["выплата зп", "аванс", "бонус", "прочие начисления", "удержание"] },
          payment_method: { type: "string", enum: ["mbank", "odengi", "bakai", "abank", "cash"] },
          comment: { type: "string" }
        }
      },
      EmployeeProfile: {
        type: "object",
        properties: {
          user_id: { type: "string", format: "uuid" },
          login: { type: "string", example: "consultant1" },
          full_name: { type: "string", example: "Айбек Исаев" },
          role: { type: "string", enum: ["admin", "supervisor", "consultant", "smm"] },
          phone: { type: "string", nullable: true },
          color: { type: "string", example: "#3B82F6" },
          is_active: { type: "boolean" }
        }
      },
      EmployeeCreatePayload: {
        type: "object",
        required: ["login", "password", "full_name", "role"],
        properties: {
          login: { type: "string", minLength: 3 },
          password: { type: "string", minLength: 6 },
          full_name: { type: "string", minLength: 2 },
          role: { type: "string", enum: ["admin", "supervisor", "consultant", "smm"] },
          phone: { type: "string" },
          color: { type: "string" }
        }
      },
      EmployeeUpdatePayload: {
        type: "object",
        properties: {
          full_name: { type: "string" },
          role: { type: "string", enum: ["admin", "supervisor", "consultant", "smm"] },
          phone: { type: "string", nullable: true },
          color: { type: "string" },
          is_active: { type: "boolean" }
        }
      },
      SellersOverviewResponse: {
        type: "object",
        properties: {
          detail: {
            type: "object",
            properties: {
              count: { type: "integer", example: 142 },
              next: { type: "string", nullable: true },
              previous: { type: "string", nullable: true },
              results: {
                type: "array",
                items: { $ref: "#/components/schemas/SellerItem" }
              }
            }
          }
        }
      },
      SellerDetailResponse: {
        type: "object",
        properties: {
          detail: {
            type: "object",
            properties: {
              organization_id: { type: "integer", example: 1024 },
              seller_name: { type: "string" },
              store: { type: "string" },
              balance: { type: "number" }
            }
          }
        }
      }
    }
  }
};

const targetPath = path.resolve(__dirname, '../public/openapi.json');
fs.writeFileSync(targetPath, JSON.stringify(openapi, null, 2), 'utf-8');
console.log('Successfully generated public/openapi.json with ' + Object.keys(openapi.paths).length + ' endpoints.');
