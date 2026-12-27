import type { PlaygroundProfile, PlaygroundSyntax } from './playground.ts';
import type { ValidationKind } from '../../../packages/cli/src/schema-core.ts';

export interface PlaygroundExample {
  id: string;
  title: string;
  description: string;
  syntax: PlaygroundSyntax;
  kind: ValidationKind;
  text: string;
  /** Optional composite manifest JSON text. */
  manifestText?: string;
  /** Preloaded expression text for the expression panel. */
  expression?: string;
  /** Preloaded logic request for the logic panel. */
  logicRequest?: { kind: 'computed' | 'handler'; name: string; args: unknown[] };
  /** Default profile selected in the RenderPlan viewer. */
  profile?: PlaygroundProfile;
}

const PAGE_JSON = `{
  "name": "welcome-page",
  "description": "Minimal page: heading, text and a button inside a card.",
  "state": {
    "greeting": "Hello"
  },
  "root": {
    "type": "ui/card",
    "children": [
      {
        "type": "ui/heading",
        "props": {
          "textKey": "page.title",
          "headingLevel": 1
        }
      },
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "values.greeting"
          }
        }
      },
      {
        "type": "ui/button",
        "props": {
          "textKey": "page.continue"
        }
      }
    ]
  }
}
`;

const FORM_JSON = `{
  "name": "customer-form",
  "description": "Form example: bound input, computed expression and a local button effect.",
  "state": {
    "customer": "Ada"
  },
  "root": {
    "type": "ui/form",
    "id": "customerForm",
    "children": [
      {
        "type": "ui/input-text",
        "props": {
          "name": "customer",
          "labelKey": "form.customer.label",
          "value": {
            "$bind": "values.customer"
          }
        }
      },
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "string.upper(values.customer)"
          }
        }
      },
      {
        "type": "ui/button",
        "props": {
          "textKey": "form.submit"
        },
        "events": {
          "press": {
            "type": "local",
            "effects": [
              {
                "type": "setValue",
                "path": "values.customer",
                "value": "Grace"
              }
            ]
          }
        }
      }
    ]
  }
}
`;

const LIST_JSON = `{
  "name": "product-list",
  "description": "List example: $for over state rows with empty fallback and badges.",
  "state": {
    "products": [
      {
        "id": "p-1",
        "name": "Widget",
        "price": 40
      },
      {
        "id": "p-2",
        "name": "Gadget",
        "price": 20
      }
    ]
  },
  "root": {
    "type": "ui/card",
    "children": [
      {
        "type": "ui/heading",
        "props": {
          "textKey": "products.title"
        }
      },
      {
        "$for": {
          "items": "values.products",
          "as": "product",
          "key": "$self.id"
        },
        "children": [
          {
            "type": "ui/text",
            "props": {
              "text": {
                "$expr": "string.upper(args.product.name)"
              }
            }
          },
          {
            "type": "ui/badge",
            "props": {
              "text": {
                "$expr": "format.number(args.product.price, meta.locale)"
              }
            }
          }
        ],
        "empty": {
          "type": "ui/text",
          "props": {
            "textKey": "products.empty"
          }
        }
      }
    ]
  }
}
`;

const DETAIL_JSON = `{
  "name": "order-detail",
  "description": "Detail example: inputs, conditional status badge and a summary card.",
  "inputs": {
    "orderId": {
      "type": "string",
      "required": true
    },
    "status": {
      "type": "string",
      "default": "open"
    }
  },
  "state": {
    "lines": 2,
    "total": 120
  },
  "root": {
    "type": "ui/card",
    "children": [
      {
        "type": "ui/heading",
        "props": {
          "textKey": "order.title",
          "headingLevel": 2
        }
      },
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "args.orderId"
          }
        }
      },
      {
        "$if": "args.status == 'open'",
        "then": {
          "type": "ui/badge",
          "props": {
            "textKey": "order.status.open"
          }
        },
        "else": {
          "type": "ui/badge",
          "props": {
            "textKey": "order.status.closed"
          }
        }
      },
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "format.number(values.total, meta.locale)"
          }
        }
      }
    ]
  }
}
`;

const CONTROL_FLOW_JSON = `{
  "name": "control-flow-page",
  "description": "$if/elif/else, $for with empty fallback and $slot outlet.",
  "state": {
    "showDetails": true,
    "rows": [
      {
        "id": "r-1",
        "name": "alpha"
      },
      {
        "id": "r-2",
        "name": "beta"
      }
    ]
  },
  "slots": {
    "header": {
      "fallback": {
        "type": "ui/heading",
        "props": {
          "textKey": "control.header"
        }
      }
    }
  },
  "root": {
    "type": "ui/card",
    "children": [
      {
        "$slot": "header"
      },
      {
        "$if": "values.showDetails",
        "then": [
          {
            "type": "ui/text",
            "props": {
              "textKey": "control.details"
            }
          },
          {
            "type": "ui/badge",
            "props": {
              "textKey": "control.on"
            }
          }
        ],
        "elif": [
          {
            "when": "values.rows.length == 0",
            "then": {
              "type": "ui/text",
              "props": {
                "textKey": "control.empty"
              }
            }
          }
        ],
        "else": {
          "type": "ui/text",
          "props": {
            "textKey": "control.off"
          }
        }
      },
      {
        "$for": {
          "items": "values.rows",
          "as": "row",
          "index": "idx",
          "key": "$self.id"
        },
        "children": {
          "type": "ui/text",
          "props": {
            "text": {
              "$expr": "string.upper(args.row.name)"
            }
          }
        },
        "empty": {
          "type": "ui/text",
          "props": {
            "textKey": "control.empty"
          }
        }
      }
    ]
  }
}
`;

const EVENTS_ACTIONS_JSON = `{
  "name": "events-actions",
  "description": "Event handlers with local effects: setValue, setMeta and a conditional action.",
  "state": {
    "count": 0,
    "open": false
  },
  "root": {
    "type": "ui/card",
    "children": [
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "values.count"
          }
        }
      },
      {
        "type": "ui/button",
        "props": {
          "textKey": "events.increment"
        },
        "events": {
          "press": [
            {
              "type": "local",
              "effects": [
                {
                  "type": "setValue",
                  "path": "values.count",
                  "value": {
                    "$expr": "values.count + 1"
                  }
                },
                {
                  "type": "setMeta",
                  "path": "meta.ui",
                  "meta": {
                    "clicked": true
                  }
                }
              ]
            }
          ]
        }
      },
      {
        "type": "ui/button",
        "props": {
          "textKey": "events.toggle"
        },
        "events": {
          "press": [
            {
              "type": "local",
              "effects": [
                {
                  "type": "setValue",
                  "path": "values.open",
                  "value": {
                    "$expr": "!values.open"
                  }
                }
              ]
            },
            {
              "if": "values.open",
              "then": {
                "type": "operation",
                "name": "demo.open"
              },
              "else": {
                "type": "operation",
                "name": "demo.close"
              }
            }
          ]
        }
      }
    ]
  }
}
`;

const LOGIC_JSON = `{
  "name": "pricing-logic",
  "description": "Inline logic: computed subtotal/discounted and a handler with steps.",
  "state": {
    "quantity": 2,
    "price": 40
  },
  "logic": {
    "computed": {
      "subtotal": {
        "params": [
          "price",
          "quantity"
        ],
        "expr": "args.price * args.quantity"
      },
      "discounted": {
        "params": [
          "price",
          "quantity"
        ],
        "steps": [
          {
            "let": "subtotal",
            "expr": "args.price * args.quantity"
          },
          {
            "return": {
              "$expr": "args.subtotal > 100 ? args.subtotal * 0.9 : args.subtotal"
            }
          }
        ]
      }
    },
    "handlers": {
      "quote": {
        "params": [
          "price",
          "quantity"
        ],
        "steps": [
          {
            "if": "args.quantity <= 0",
            "then": {
              "return": {
                "ok": false,
                "reason": "empty"
              }
            }
          },
          {
            "callAction": {
              "type": "operation",
              "name": "sales.quote",
              "input": {
                "$expr": "args.price * args.quantity"
              }
            },
            "result": "quoted"
          },
          {
            "return": {
              "quoted": {
                "$expr": "args.quoted"
              }
            }
          }
        ]
      }
    }
  },
  "root": {
    "type": "ui/card",
    "children": [
      {
        "type": "ui/heading",
        "props": {
          "textKey": "pricing.title"
        }
      },
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "subtotal(values.price, values.quantity)"
          }
        }
      },
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "discounted(values.price, values.quantity)"
          }
        }
      }
    ]
  }
}
`;

const COMPOSITE_DOCUMENT_JSON = `{
  "name": "order-card",
  "description": "Composite component document (type sales/order-card): inputs, slots, $bind forwarding, emit and command target.",
  "inputs": {
    "orderId": {
      "type": "string",
      "required": true
    },
    "customer": {
      "type": "string",
      "bindable": true
    }
  },
  "slots": {
    "header": {
      "fallback": {
        "type": "ui/heading",
        "props": {
          "textKey": "sales.order.title"
        }
      }
    }
  },
  "root": {
    "type": "ui/form",
    "id": "orderForm",
    "children": [
      {
        "$slot": "header"
      },
      {
        "type": "ui/input-text",
        "id": "customerInput",
        "props": {
          "name": "customer",
          "labelKey": "sales.order.customer.label",
          "value": {
            "$bind": "args.customer"
          }
        }
      },
      {
        "type": "ui/button",
        "props": {
          "textKey": "sales.order.open"
        },
        "events": {
          "press": {
            "type": "local",
            "effects": [
              {
                "type": "emit",
                "event": "open",
                "payload": {
                  "id": {
                    "$expr": "args.orderId"
                  }
                }
              }
            ]
          }
        }
      }
    ]
  }
}
`;

const COMPOSITE_MANIFEST_JSON = `{
  "type": "sales/order-card",
  "version": "1.0.0",
  "tier": "composite",
  "source": "order-card.json",
  "profiles": [
    "web",
    "web-ssr",
    "flutter",
    "react-native",
    "email",
    "print"
  ],
  "events": {
    "open": {
      "payload": {
        "id": "string"
      }
    }
  },
  "commands": {
    "focusCustomer": {
      "forward": {
        "target": "customerInput",
        "command": "focus"
      }
    },
    "validateCustomer": {
      "forward": {
        "target": "customerInput",
        "command": "validate"
      }
    }
  },
  "dependencies": {
    "ui/card": "^1.0.0",
    "ui/input-text": "^1.0.0"
  },
  "i18n": {
    "namespace": "sales.order",
    "keys": [
      "sales.order.title",
      "sales.order.customer.label",
      "sales.order.open"
    ]
  }
}
`;

const ROUTER_JSON = `{
  "name": "shop-router",
  "routes": [
    {
      "path": "/",
      "to": "shop/home"
    },
    {
      "path": "/products/:id",
      "to": "shop/product-detail"
    }
  ]
}
`;

const STYLE_JSON = `{
  "name": "styled-card",
  "description": "Style AST example: tokens, reactive $expr value, state and breakpoint.",
  "state": {
    "busy": false
  },
  "root": {
    "type": "ui/card",
    "style": {
      "display": "flex",
      "flexDirection": "column",
      "gap": {
        "$token": "space.3"
      },
      "padding": {
        "$token": "space.4"
      },
      "opacity": {
        "$expr": "values.busy ? 0.6 : 1"
      },
      "states": {
        "disabled": {
          "opacity": 0.5
        }
      },
      "breakpoints": {
        "md": {
          "padding": {
            "$token": "space.6"
          }
        }
      }
    },
    "children": [
      {
        "type": "ui/heading",
        "props": {
          "textKey": "style.title"
        }
      },
      {
        "type": "ui/text",
        "props": {
          "textKey": "style.body"
        }
      }
    ]
  }
}
`;

const JSONC_DOCUMENT = `{
  // JSONC authoring: comments are ignored by the codec.
  "name": "jsonc-page",
  "description": "JSONC document with line and block comments.",
  "state": {
    "username": "Ada"
  },
  /* Block comments are also allowed outside strings. */
  "root": {
    "type": "ui/card",
    "children": [
      {
        "type": "ui/heading",
        "props": {
          "textKey": "jsonc.title"
        }
      },
      {
        "type": "ui/text",
        "props": {
          "text": {
            "$expr": "string.upper(values.username)"
          }
        }
      }
    ]
  }
}
`;

const YAML_DOCUMENT = `name: yaml-expr-page
description: YAML 1.2 document with !expr tags.
state:
  total: 120
inputs:
  orderId:
    type: string
    required: true
root:
  type: ui/card
  children:
    - type: ui/heading
      props:
        textKey: yaml.title
    - type: ui/text
      props:
        text: !expr "values.total > 100 ? 'big' : 'small'"
    - type: ui/text
      props:
        text: !expr args.orderId
`;

const XML_DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?>
<ui-document>
  <field name="name"><string>xml-page</string></field>
  <field name="description"><string>UI-XML typed document example.</string></field>
  <field name="root"><object>
    <field name="type"><string>ui/card</string></field>
    <field name="children"><array>
      <object>
        <field name="type"><string>ui/heading</string></field>
        <field name="props"><object>
          <field name="textKey"><string>xml.title</string></field>
        </object></field>
      </object>
      <object>
        <field name="type"><string>ui/text</string></field>
        <field name="props"><object>
          <field name="text"><expr>args.orderId</expr></field>
        </object></field>
      </object>
    </array></field>
  </object></field>
</ui-document>
`;

export const PLAYGROUND_EXAMPLES: readonly PlaygroundExample[] = [
  {
    id: 'page',
    title: 'Page',
    description: 'Minimal page with heading, text and button.',
    syntax: 'json',
    kind: 'ui-json',
    text: PAGE_JSON,
    expression: 'values.greeting',
    profile: 'web',
  },
  {
    id: 'form',
    title: 'Form',
    description: 'Bound form input, computed expression and local button effect.',
    syntax: 'json',
    kind: 'ui-json',
    text: FORM_JSON,
    expression: 'string.upper(values.customer)',
    profile: 'web',
  },
  {
    id: 'list',
    title: 'List',
    description: '$for over state rows with empty fallback and badges.',
    syntax: 'json',
    kind: 'ui-json',
    text: LIST_JSON,
    expression: 'format.number(args.product.price, meta.locale)',
    profile: 'web',
  },
  {
    id: 'detail',
    title: 'Detail',
    description: 'Inputs, conditional status badge and summary card.',
    syntax: 'json',
    kind: 'ui-json',
    text: DETAIL_JSON,
    expression: 'args.status == \'open\'',
    profile: 'web-ssr',
  },
  {
    id: 'control-flow',
    title: 'Control flow',
    description: '$if/elif/else, $for with empty fallback and $slot outlet.',
    syntax: 'json',
    kind: 'ui-json',
    text: CONTROL_FLOW_JSON,
    expression: 'values.showDetails ? count(values.rows) : 0',
    profile: 'web',
  },
  {
    id: 'events-actions',
    title: 'Events & actions',
    description: 'Event handlers with local effects and a conditional action.',
    syntax: 'json',
    kind: 'ui-json',
    text: EVENTS_ACTIONS_JSON,
    expression: '!values.open',
    profile: 'web',
  },
  {
    id: 'logic',
    title: 'Logic computed & handler',
    description: 'Inline logic computed exports and a handler; preloads the logic panel.',
    syntax: 'json',
    kind: 'ui-json',
    text: LOGIC_JSON,
    expression: 'values.price * values.quantity',
    logicRequest: { kind: 'computed', name: 'discounted', args: [40, 2] },
    profile: 'web',
  },
  {
    id: 'composite',
    title: 'Composite component + manifest',
    description: 'Composite document with a companion manifest in the manifest editor.',
    syntax: 'json',
    kind: 'ui-json',
    text: COMPOSITE_DOCUMENT_JSON,
    manifestText: COMPOSITE_MANIFEST_JSON,
    expression: 'args.orderId',
    profile: 'web',
  },
  {
    id: 'router',
    title: 'Router',
    description: 'Router document with static and parameterized routes.',
    syntax: 'json',
    kind: 'router',
    text: ROUTER_JSON,
    expression: 'meta.route.params.id',
  },
  {
    id: 'style',
    title: 'Style',
    description: 'Style AST with tokens, reactive $expr, state and breakpoints.',
    syntax: 'json',
    kind: 'ui-json',
    text: STYLE_JSON,
    expression: 'values.busy ? 0.6 : 1',
    profile: 'web',
  },
  {
    id: 'jsonc',
    title: 'JSONC',
    description: 'JSONC authoring with line and block comments.',
    syntax: 'jsonc',
    kind: 'ui-json',
    text: JSONC_DOCUMENT,
    expression: 'string.upper(values.username)',
    profile: 'web',
  },
  {
    id: 'yaml-expr',
    title: 'YAML !expr',
    description: 'YAML 1.2 document with !expr scalar tags.',
    syntax: 'yaml',
    kind: 'ui-json',
    text: YAML_DOCUMENT,
    expression: "values.total > 100 ? 'big' : 'small'",
    profile: 'web',
  },
  {
    id: 'ui-xml',
    title: 'UI-XML',
    description: 'Typed UI-XML document with nested objects and arrays.',
    syntax: 'xml',
    kind: 'ui-json',
    text: XML_DOCUMENT,
    expression: 'args.orderId',
    profile: 'web',
  },
];

export function findPlaygroundExample(id: string): PlaygroundExample | undefined {
  return PLAYGROUND_EXAMPLES.find((example) => example.id === id);
}
