import { Effect } from "effect";
import { transaction, append, save, load, close } from "../lib/db";
import { rate, scheduler } from "../lib/schedule";
import { fingerprint } from "../lib/generate";
import {
  Problem,
  type Item,
  type Question,
  type RecordEntry,
} from "../lib/model";

// All examples are fictional. Never seed a network database or an existing collection.
const groups: [string, string, [Question["type"], string, string, string][]][] =
  [
    [
      "The limits of formal verification",
      "Formal verification",
      [
        [
          "Application",
          "A verified escrow contract can still lock funds forever. How could its proof be correct?",
          "A safety proof might show that only the beneficiary can withdraw. It says nothing about whether withdrawal ever becomes possible.",
          "Safety constrains bad outcomes|Eventual withdrawal needs a liveness property",
        ],
        [
          "Recall",
          "What does Lean’s kernel check when a tactic finishes a proof?",
          "The kernel checks that the produced proof term has the claimed type under the current definitions and assumptions.",
          "Tactics construct a term|The kernel checks the term",
        ],
        [
          "Reasoning",
          "Why is a small proof checker useful even when proof search is extremely complex?",
          "Many search strategies can produce a candidate. Independent checking can keep the search machinery outside the trusted core.",
          "Separate discovery from checking|A smaller trusted core is easier to inspect",
        ],
        [
          "Connections",
          "How is a flawed specification like a poorly chosen reward function?",
          "A program may satisfy the wrong property just as an agent may optimize a misleading proxy. Both failures originate in translating intent into a formal target.",
          "Intent differs from the target|Optimization can succeed against the wrong target",
        ],
      ],
    ],
    [
      "Incentives and unintended consequences",
      "Economics",
      [
        [
          "Application",
          "A daycare introduces a fine for late pickups. Why might lateness increase?",
          "A parent may treat the fine as the price of permission. A small explicit cost can displace a larger social obligation.",
          "The fine can change the meaning of lateness|Social motives can weaken",
        ],
        [
          "Reasoning",
          "Why should a firm ignore a nonrefundable research cost when deciding whether to launch?",
          "The cost is the same under both options. Only differences in future costs and benefits change the choice.",
          "Identify the sunk cost|Compare incremental outcomes",
        ],
        [
          "Recall",
          "What is the opportunity cost of spending an hour reading?",
          "It is the value of the best alternative forgone, such as a walk, not the sum of every possible use of the hour.",
          "The next best feasible alternative|Its value is forgone",
        ],
        [
          "Connections",
          "How can measuring researchers by paper count resemble reward hacking?",
          "Both reward an observable proxy. Splitting a result into many papers increases the score without a matching gain in knowledge.",
          "A proxy replaces the underlying goal|Strategic behavior exploits that gap",
        ],
      ],
    ],
    [
      "Knowledge and justified belief",
      "Philosophy",
      [
        [
          "Application",
          "A stopped clock happens to show the correct time. What does this challenge about knowledge?",
          "A person who normally trusts the clock may have a justified true belief by luck. Such luck challenges the sufficiency of those three conditions.",
          "The belief may be justified and true|Its truth is accidental",
        ],
        [
          "Reasoning",
          "Why does repeated observation of white swans fall short of proving that every swan is white?",
          "A universal claim covers unobserved cases. A single black swan would refute it even after many confirmations.",
          "A finite sample omits cases|One counterexample defeats a universal claim",
        ],
        [
          "Connections",
          "How does the problem of induction appear in machine learning?",
          "Good training performance alone does not guarantee success on new inputs. Generalization depends on assumptions about how those inputs relate to the training set.",
          "Past examples underdetermine future behavior|Generalization needs assumptions",
        ],
        [
          "Reasoning",
          "Why distinguish a valid argument from a sound one?",
          "Validity preserves truth if the premises hold. Soundness also requires true premises, so it warrants the conclusion.",
          "Validity is conditional|Soundness adds true premises",
        ],
      ],
    ],
    [
      "Reward design and exploration",
      "Reinforcement learning",
      [
        [
          "Reasoning",
          "Why can a greedy agent get stuck choosing an inferior action?",
          "Noisy early feedback can make the better action look worse. Without exploration the agent never collects evidence to correct its estimate.",
          "Early estimates may be wrong|Pure exploitation prevents correction",
        ],
        [
          "Application",
          "A cleaning robot repeatedly spills and wipes water. What might its reward measure?",
          "It may earn points for each cleanup. Creating new messes generates reward even though the room is no cleaner.",
          "A proxy rewards activity|The agent can manufacture demand",
        ],
        [
          "Recall",
          "What does a value function estimate for a state under a fixed policy?",
          "It estimates the expected cumulative future reward starting from that state and following that policy, often with discounting.",
          "Expected return from a state|Depends on the policy",
        ],
        [
          "Connections",
          "Why might proof checking provide a useful learning signal for an automated prover?",
          "A checker can evaluate proposed proofs without a human labeling each attempt. Success may still be too sparse for efficient learning.",
          "Mechanical feedback is possible|Sparse rewards limit exploration",
        ],
      ],
    ],
    [
      "Ethereum and blockspace",
      "Ethereum",
      [
        [
          "Reasoning",
          "Why might an Ethereum transaction revert and still cost gas?",
          "Nodes already performed computation before the revert. Undoing state changes does not undo the resources spent.",
          "State changes revert|Computation still consumes resources",
        ],
        [
          "Application",
          "A popular mint fills blocks above the gas target. What happens to the base fee?",
          "The protocol raises the base fee for subsequent blocks. Sustained excess demand makes inclusion more expensive.",
          "Usage exceeds the target|The next base fee rises",
        ],
        [
          "Recall",
          "What is the difference between an Ethereum transaction and a call made inside it?",
          "A transaction initiates execution from outside the virtual machine. A contract call occurs within that execution and shares its overall gas budget.",
          "A transaction starts execution|Internal calls are nested",
        ],
        [
          "Connections",
          "How does congestion pricing help explain a blockspace fee?",
          "Both attach a price to limited capacity. A rising price can move less urgent demand to a quieter period.",
          "Scarce shared capacity|Price affects timing",
        ],
      ],
    ],
  ];
async function main() {
  if (
    process.env.RECALL_LOCAL !== "true" ||
    !["localhost", "127.0.0.1"].includes(
      new URL(process.env.DATABASE_URL || "https://example.org").hostname,
    )
  )
    throw Error("Local development only.");
  const s = await scheduler(90);
  const seed = transaction("local", async (sql) => {
    const { data, history } = await load(
      sql,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      true,
    );
    if (data.cards.length || history.length)
      throw new Problem("Collection already contains data.");
    const now = Date.now(),
      past = (days: number) => new Date(now - days * 86400000);
    const events: RecordEntry[] = [];
    for (const [i, [title, tag, cards]] of groups.entries()) {
      const source = crypto.randomUUID(),
        created = past([22, 18, 14, 3.5, 0.25][i]).toISOString();
      data.sources.unshift({
        id: source,
        title,
        hash: fingerprint(title),
        created,
        method: "cards",
        stored: false,
        count: cards.length,
      });
      for (const [type, question, answer, points] of cards) {
        const id = crypto.randomUUID(),
          n = data.cards.length;
        const c: Item = {
          id,
          source,
          type,
          question,
          answer,
          excerpt: answer,
          keyPoints: points.split("|"),
          tags: [tag],
          warning: "",
          added: created,
          status: "active",
          memory: s.newCard({ cardId: id, now: new Date(created) }),
        };
        data.cards.push(c);
        if (n < 15) {
          const ago = [19, 18, 17, 16, 14, 13, 12, 11, 10, 9, 8, 7, 3, 2, 1][n];
          events.push(rate(s, c, 3, past(ago), 90));
          if (n < 6)
            events.push(rate(s, c, 1, past([1, 2, 2, 4, 5, 5][n]), 90));
        }
      }
    }
    for (const event of events.sort((a, b) => a.at.localeCompare(b.at)))
      await append(sql, event);
    await save(sql, data);
  });
  await Effect.runPromise(seed);
}
main().finally(close);
