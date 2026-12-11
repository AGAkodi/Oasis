/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/oasis.json`.
 */
export type Oasis = {
  address: '57tFa9JdWYhGuWK2SeoibAa5nasEfq45oa1yT2G3WWLi';
  metadata: {
    name: 'oasis';
    version: '0.1.0';
    spec: '0.1.0';
    description: 'Oasis on-chain rulebook and verdict record (devnet)';
  };
  instructions: [
    {
      name: 'commitVerdict';
      docs: [
        "Commit a verdict before its outcome is known. `seq` must equal the user's next sequence.",
      ];
      discriminator: [59, 124, 35, 166, 55, 64, 206, 209];
      accounts: [
        {
          name: 'agent';
          writable: true;
          signer: true;
        },
        {
          name: 'config';
          pda: {
            seeds: [
              {
                kind: 'const';
                value: [99, 111, 110, 102, 105, 103];
              },
            ];
          };
        },
        {
          name: 'user';
        },
        {
          name: 'counter';
          writable: true;
          pda: {
            seeds: [
              {
                kind: 'const';
                value: [99, 111, 117, 110, 116, 101, 114];
              },
              {
                kind: 'account';
                path: 'user';
              },
            ];
          };
        },
        {
          name: 'verdict';
          writable: true;
          pda: {
            seeds: [
              {
                kind: 'const';
                value: [118, 101, 114, 100, 105, 99, 116];
              },
              {
                kind: 'account';
                path: 'user';
              },
              {
                kind: 'arg';
                path: 'seq';
              },
            ];
          };
        },
        {
          name: 'systemProgram';
          address: '11111111111111111111111111111111';
        },
      ];
      args: [
        {
          name: 'seq';
          type: 'u64';
        },
        {
          name: 'tokenMint';
          type: 'pubkey';
        },
        {
          name: 'side';
          type: 'u8';
        },
        {
          name: 'decision';
          type: 'u8';
        },
        {
          name: 'confidenceBps';
          type: 'u16';
        },
        {
          name: 'rulebookVersion';
          type: 'u32';
        },
        {
          name: 'evidenceHash';
          type: {
            array: ['u8', 32];
          };
        },
        {
          name: 'entryPriceE9';
          type: 'u64';
        },
        {
          name: 'horizonSecs';
          type: 'u32';
        },
      ];
    },
    {
      name: 'initConfig';
      docs: ['Set the agent key allowed to commit and settle verdicts. Once.'];
      discriminator: [23, 235, 115, 232, 168, 96, 1, 231];
      accounts: [
        {
          name: 'admin';
          writable: true;
          signer: true;
        },
        {
          name: 'config';
          writable: true;
          pda: {
            seeds: [
              {
                kind: 'const';
                value: [99, 111, 110, 102, 105, 103];
              },
            ];
          };
        },
        {
          name: 'systemProgram';
          address: '11111111111111111111111111111111';
        },
      ];
      args: [
        {
          name: 'agent';
          type: 'pubkey';
        },
      ];
    },
    {
      name: 'settleVerdict';
      docs: ['Settle a verdict once its horizon has passed. Only once.'];
      discriminator: [89, 200, 163, 124, 96, 26, 94, 118];
      accounts: [
        {
          name: 'agent';
          signer: true;
        },
        {
          name: 'config';
          pda: {
            seeds: [
              {
                kind: 'const';
                value: [99, 111, 110, 102, 105, 103];
              },
            ];
          };
        },
        {
          name: 'user';
        },
        {
          name: 'verdict';
          writable: true;
          pda: {
            seeds: [
              {
                kind: 'const';
                value: [118, 101, 114, 100, 105, 99, 116];
              },
              {
                kind: 'account';
                path: 'user';
              },
              {
                kind: 'arg';
                path: 'seq';
              },
            ];
          };
        },
      ];
      args: [
        {
          name: 'seq';
          type: 'u64';
        },
        {
          name: 'outcomePriceE9';
          type: 'u64';
        },
        {
          name: 'result';
          type: 'u8';
        },
      ];
    },
    {
      name: 'upsertRulebook';
      docs: ["Create or update the signer's own rulebook. Bumps the version."];
      discriminator: [196, 253, 0, 22, 14, 192, 205, 218];
      accounts: [
        {
          name: 'user';
          writable: true;
          signer: true;
        },
        {
          name: 'rulebook';
          writable: true;
          pda: {
            seeds: [
              {
                kind: 'const';
                value: [114, 117, 108, 101, 98, 111, 111, 107];
              },
              {
                kind: 'account';
                path: 'user';
              },
            ];
          };
        },
        {
          name: 'systemProgram';
          address: '11111111111111111111111111111111';
        },
      ];
      args: [
        {
          name: 'rulesHash';
          type: {
            array: ['u8', 32];
          };
        },
        {
          name: 'ruleCount';
          type: 'u16';
        },
      ];
    },
  ];
  accounts: [
    {
      name: 'agentConfig';
      discriminator: [253, 238, 178, 11, 45, 187, 48, 224];
    },
    {
      name: 'counter';
      discriminator: [255, 176, 4, 245, 188, 253, 124, 25];
    },
    {
      name: 'rulebook';
      discriminator: [52, 178, 19, 148, 163, 83, 84, 225];
    },
    {
      name: 'verdict';
      discriminator: [169, 1, 171, 69, 24, 106, 66, 193];
    },
  ];
  events: [
    {
      name: 'configInitialized';
      discriminator: [181, 49, 200, 156, 19, 167, 178, 91];
    },
    {
      name: 'rulebookUpserted';
      discriminator: [24, 176, 244, 214, 126, 55, 22, 69];
    },
    {
      name: 'verdictCommitted';
      discriminator: [82, 77, 199, 90, 210, 172, 91, 73];
    },
    {
      name: 'verdictSettled';
      discriminator: [22, 37, 95, 129, 233, 148, 146, 49];
    },
  ];
  errors: [
    {
      code: 6000;
      name: 'unauthorized';
      msg: 'Signer is not allowed to do this';
    },
    {
      code: 6001;
      name: 'wrongSeq';
      msg: "seq must equal the user's next sequence number";
    },
    {
      code: 6002;
      name: 'tooEarly';
      msg: "The verdict's horizon has not passed yet";
    },
    {
      code: 6003;
      name: 'alreadySettled';
      msg: 'The verdict is already settled';
    },
    {
      code: 6004;
      name: 'badEnum';
      msg: 'A field is outside its allowed values';
    },
    {
      code: 6005;
      name: 'overflow';
      msg: 'Arithmetic overflow';
    },
  ];
  types: [
    {
      name: 'agentConfig';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'admin';
            type: 'pubkey';
          },
          {
            name: 'agent';
            type: 'pubkey';
          },
          {
            name: 'bump';
            type: 'u8';
          },
        ];
      };
    },
    {
      name: 'configInitialized';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'admin';
            type: 'pubkey';
          },
          {
            name: 'agent';
            type: 'pubkey';
          },
        ];
      };
    },
    {
      name: 'counter';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'nextSeq';
            type: 'u64';
          },
          {
            name: 'bump';
            type: 'u8';
          },
        ];
      };
    },
    {
      name: 'rulebook';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'authority';
            type: 'pubkey';
          },
          {
            name: 'version';
            type: 'u32';
          },
          {
            name: 'rulesHash';
            type: {
              array: ['u8', 32];
            };
          },
          {
            name: 'ruleCount';
            type: 'u16';
          },
          {
            name: 'updatedAt';
            type: 'i64';
          },
          {
            name: 'bump';
            type: 'u8';
          },
        ];
      };
    },
    {
      name: 'rulebookUpserted';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'user';
            type: 'pubkey';
          },
          {
            name: 'version';
            type: 'u32';
          },
          {
            name: 'rulesHash';
            type: {
              array: ['u8', 32];
            };
          },
          {
            name: 'ruleCount';
            type: 'u16';
          },
          {
            name: 'updatedAt';
            type: 'i64';
          },
        ];
      };
    },
    {
      name: 'verdict';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'user';
            type: 'pubkey';
          },
          {
            name: 'seq';
            type: 'u64';
          },
          {
            name: 'tokenMint';
            type: 'pubkey';
          },
          {
            name: 'side';
            type: 'u8';
          },
          {
            name: 'decision';
            type: 'u8';
          },
          {
            name: 'confidenceBps';
            type: 'u16';
          },
          {
            name: 'rulebookVersion';
            type: 'u32';
          },
          {
            name: 'evidenceHash';
            type: {
              array: ['u8', 32];
            };
          },
          {
            name: 'entryPriceE9';
            type: 'u64';
          },
          {
            name: 'horizonSecs';
            type: 'u32';
          },
          {
            name: 'committedAt';
            type: 'i64';
          },
          {
            name: 'settled';
            type: 'bool';
          },
          {
            name: 'outcomePriceE9';
            type: 'u64';
          },
          {
            name: 'result';
            type: 'u8';
          },
          {
            name: 'bump';
            type: 'u8';
          },
        ];
      };
    },
    {
      name: 'verdictCommitted';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'user';
            type: 'pubkey';
          },
          {
            name: 'seq';
            type: 'u64';
          },
          {
            name: 'tokenMint';
            type: 'pubkey';
          },
          {
            name: 'side';
            type: 'u8';
          },
          {
            name: 'decision';
            type: 'u8';
          },
          {
            name: 'confidenceBps';
            type: 'u16';
          },
          {
            name: 'rulebookVersion';
            type: 'u32';
          },
          {
            name: 'evidenceHash';
            type: {
              array: ['u8', 32];
            };
          },
          {
            name: 'entryPriceE9';
            type: 'u64';
          },
          {
            name: 'horizonSecs';
            type: 'u32';
          },
          {
            name: 'committedAt';
            type: 'i64';
          },
        ];
      };
    },
    {
      name: 'verdictSettled';
      type: {
        kind: 'struct';
        fields: [
          {
            name: 'user';
            type: 'pubkey';
          },
          {
            name: 'seq';
            type: 'u64';
          },
          {
            name: 'outcomePriceE9';
            type: 'u64';
          },
          {
            name: 'result';
            type: 'u8';
          },
          {
            name: 'settledAt';
            type: 'i64';
          },
        ];
      };
    },
  ];
};
