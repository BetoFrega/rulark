---
name: rewrite-rules
description: Use when a Rule in Rulark is confusing - a person says they do not understand it, asks a question that shows they read it wrong, or marked it for refinement because it is hard to follow - to rewrite it in plain words without changing what it decides.
---

# Rewrite a confusing Rule

Goal: a person who reads only the new text says what the product does, and says the same thing the old text meant. [write-rules](../write-rules/SKILL.md) still holds for every write: linking, `request`, the review before writing, and changing a Rule.

## Read
Read the Rule with `get_rule`, with its questions. The text you rewrite is the pending version when there is one, else the approved one. Read the Rules it names or shares terms with, and the code that does what it says.
Write down every behavior its sentence and examples decide, one line each. This list is what the rewrite must keep.

## Find what confuses
Name each cause, quoting the words:
- several behaviors in one sentence;
- a reader cannot tell who does what, or when;
- a term no Rule or glossary defines;
- a condition buried in an exception or a clause inside a clause;
- how the code works, written as if it were behavior;
- words, examples or reasons that can go.
A question the person asked points at the cause: answer it from the new text.

## Rewrite
Say the actor, the action and the result, in words the person would use, as short as "Keep it short" in `write-rules` asks.
When the text holds more than one behavior, keep in this Rule the one its reason explains, so it keeps its history; when the reason explains several or none, the person picks. Each other behavior that no other Rule says gets a Rule of its own. Each Rule stays true read alone: when an exception moves to its own Rule, word the kept sentence so it does not promise what the other refuses.
Keep the meaning: add no behavior the person did not choose. Where plain wording would have to decide something the old text leaves open or lets be read two ways, propose an answer, ask the person, and do not write it as decided before they answer.

## Check
Give an agent that has seen neither the old text nor this conversation only the new sentences, examples and reasons, and ask it to list what the product does and what is ambiguous. A behavior of your list that it misses or reads differently, or one it adds that the text does not mean, says the text is still wrong: rewrite and check again with a new agent. After two rounds, show the person what readers still get wrong. Without a tool that starts an agent, tell the person that no independent reader checked the text.

## Show, then store
Run the review in `write-rules` on the text that passed the reader; a fix that rewords a sentence goes to a new reader.
Show the person the old text and every new one in full, in their language, and every place where you had to choose. Store after they say yes, in the language the Rule is written in, with `change_rule` on this Rule and `create_rule` for the split-off ones. On an approved Rule, the `changeReason` says that the wording changes and the behavior does not, or names what does. After a split, ask the person to approve the Rules together.
