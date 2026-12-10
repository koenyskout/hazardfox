import Hazardfox.Derived

/-!
# Monotonicity: findings survive more knowledge

Refining a model (an unknown value becomes known) never changes a condition that already had a value:
if it was true or false it stays so. So a finding made on partial information (a condition true or false)
survives completing it; an unknown condition is not a finding at all.

It holds for conditions without `heldFor` (`heldFor_not_monotone`). The instances quantifiers range over are
those of the trace, the same whatever the values, so learning values never changes them; a trace that names
*another* instance asks a different question (`universe_not_monotone`).
-/
namespace Hazardfox

/-- Information order on values: `a ⊑ b` when `a` is unknown or equal to `b`. -/
def Val.le (a b : Val) : Prop := a = .unk ∨ a = b
infix:50 " ⊑ " => Val.le
/-- The same order on three-valued truth (`none` is unknown). -/
def Kl.le (a b : Kl) : Prop := a = none ∨ a = b

/-- `M'` is the same trace as `M` (same lanes, other uses of instance names, entities), knowing at least what `M` knows. -/
structure Refines (M M' : Model) : Prop where
  state : ∀ i l, M.state i l ⊑ M'.state i l
  next : ∀ i l, M.next i l ⊑ M'.next i l
  time : ∀ i, M.time i = none ∨ M.time i = M'.time i
  since : ∀ ev i, M.since ev i = none ∨ M.since ev i = M'.since ev i
  lanes : M.lanes = M'.lanes
  uses : M.uses = M'.uses
  ends : M.ends = M'.ends
  isA : M.isA = M'.isA
  param : ∀ p, M.param p ⊑ M'.param p
  text : ∀ i w, M.text i w ⊑ M'.text i w
  ord : M.ord = M'.ord

/-- Conditions without `heldFor` (whose stretches end at an unknown step, see `heldFor_not_monotone`). -/
def Expr.plain : Expr → Bool
  | .add a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b => a.plain && b.plain
  | .not a | .prev a => a.plain
  | .heldFor _ => false
  | .ite c a b => c.plain && a.plain && b.plain
  | .some _ _ b | .count _ _ b => b.plain
  | _ => true

theorem Kl.and_mono {a a' b b' : Kl} (ha : Kl.le a a') (hb : Kl.le b b') : Kl.le (Kl.and a b) (Kl.and a' b') := by
  unfold Kl.le at *
  rcases a with _ | a <;> rcases a' with _ | a' <;> rcases b with _ | b <;> rcases b' with _ | b' <;>
    (try cases a) <;> (try cases a') <;> (try cases b) <;> (try cases b') <;> simp_all [Kl.and]

theorem Kl.not_mono {a a' : Kl} (ha : Kl.le a a') : Kl.le (Kl.not a) (Kl.not a') := by
  unfold Kl.le at *
  rcases a with _ | a <;> rcases a' with _ | a' <;> simp_all [Kl.not]

theorem Kl.or_mono {a a' b b' : Kl} (ha : Kl.le a a') (hb : Kl.le b b') : Kl.le (Kl.or a b) (Kl.or a' b') := by
  unfold Kl.le at *
  rcases a with _ | a <;> rcases a' with _ | a' <;> rcases b with _ | b <;> rcases b' with _ | b' <;>
    (try cases a) <;> (try cases a') <;> (try cases b) <;> (try cases b') <;> simp_all [Kl.or]

theorem Kl.orList_mono {α} (js : List α) (f g : α → Kl) (h : ∀ j, Kl.le (f j) (g j)) :
    Kl.le (Kl.orList (js.map f)) (Kl.orList (js.map g)) := by
  induction js with
  | nil => simp [Kl.orList, Kl.le]
  | cons j js ih => exact Kl.or_mono (h j) ih

theorem asB_mono {a b : Val} (h : a ⊑ b) : Kl.le a.asB b.asB := by
  rcases h with rfl | rfl <;> simp [Val.asB, Kl.le]

theorem val_mono {a b : Kl} (h : Kl.le a b) : Kl.val a ⊑ Kl.val b := by
  rcases h with rfl | rfl <;> simp [Kl.val, Val.le]

theorem eqV_mono {a a' b b' : Val} (ha : a ⊑ a') (hb : b ⊑ b') : Kl.le (eqV a b) (eqV a' b') := by
  rcases ha with rfl | rfl
  · simp [eqV, Kl.le]
  rcases hb with rfl | rfl
  · cases a <;> simp [eqV, Kl.le]
  · exact Or.inr rfl

theorem ltV_mono {o : String → String → Option Bool} {a a' b b' : Val} (ha : a ⊑ a') (hb : b ⊑ b') :
    Kl.le (ltV o a b) (ltV o a' b') := by
  rcases ha with rfl | rfl
  · simp [ltV, Kl.le]
  rcases hb with rfl | rfl
  · cases a <;> simp [ltV, Kl.le]
  · exact Or.inr rfl

theorem arith_mono (f : Rat → Rat → Option Rat) {a a' b b' : Val} (ha : a ⊑ a') (hb : b ⊑ b') :
    arith f a b ⊑ arith f a' b' := by
  rcases ha with rfl | rfl
  · simp [arith, Val.le]
  rcases hb with rfl | rfl
  · cases a <;> simp [arith, Val.le]
  · exact Or.inr rfl

/-- `count` is a number once every body is known, and then it no longer changes. -/
theorem count_mono (js : List Inst) (f g : Inst → Kl) (h : ∀ j, Kl.le (f j) (g j)) :
    (if (js.map f).any (· = none) then Val.unk else .num (((js.map f).filter (· = some true)).length : Nat)) ⊑
    (if (js.map g).any (· = none) then Val.unk else .num (((js.map g).filter (· = some true)).length : Nat)) := by
  by_cases hk : (js.map f).any (· = none)
  · left; rw [if_pos hk]
  · right
    have hall : ∀ j ∈ js, g j = f j := by
      intro j hj
      rcases h j with h1 | h1
      · exfalso; apply hk; simp only [List.any_eq_true, List.mem_map]
        exact ⟨f j, ⟨j, hj, rfl⟩, by simp [h1]⟩
      · exact h1.symm
    have hm : js.map g = js.map f := List.map_congr_left hall
    simp only [hm]

/-- The same trace has the same instances, whatever it knows about their values. -/
theorem Refines.known_eq {M M' : Model} (R : Refines M M') : M.known = M'.known := by
  funext e; simp only [Model.known, R.lanes, R.uses, R.ends, R.isA]

/-- **Monotonicity.** Refining the model refines every value: a known value stays, an unknown may become known. -/
theorem eval_mono {M M' : Model} (R : Refines M M') (e : Expr) (hp : e.plain = true) :
    ∀ (β : Bindings) (i : Nat), eval M β e i ⊑ eval M' β e i := by
  induction e with
  | const v => intro β i; exact Or.inr rfl
  | var x ns p =>
    intro β i
    cases p
    · simpa [eval, readLane] using R.state i _
    · simpa [eval, readLane] using R.next i _
  | name n => intro β i; exact Or.inr rfl
  | param p => intro β i; simpa [eval] using R.param p
  | add a b iha ihb | mul a b iha ihb | div a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    exact arith_mono _ (iha hp.1 β i) (ihb hp.2 β i)
  | eq a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    exact val_mono (eqV_mono (iha hp.1 β i) (ihb hp.2 β i))
  | lt a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    simp only [eval]; rw [← R.ord]; exact val_mono (ltV_mono (iha hp.1 β i) (ihb hp.2 β i))
  | not a ih =>
    intro β i
    exact val_mono (Kl.not_mono (asB_mono (ih hp β i)))
  | and a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    exact val_mono (Kl.and_mono (asB_mono (iha hp.1 β i)) (asB_mono (ihb hp.2 β i)))
  | ite c a b ihc iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    have hc := asB_mono (ihc hp.1.1 β i)
    simp only [eval]
    rcases hc with hc | hc
    · rw [hc]; exact Or.inl rfl
    · rw [← hc]
      cases (eval M β c i).asB with
      | none => exact Or.inl rfl
      | some b => cases b
                  · exact ihb hp.2 β i
                  · exact iha hp.1.2 β i
  | some n e body ih =>
    intro β i
    have : candidates M e β = candidates M' e β := by unfold candidates taken Model.related; rw [R.known_eq, R.isA]
    simp only [eval, this]
    exact val_mono (Kl.orList_mono _ _ _ fun j => asB_mono (ih hp _ i))
  | count n e body ih =>
    intro β i
    have : candidates M e β = candidates M' e β := by unfold candidates taken Model.related; rw [R.known_eq, R.isA]
    simp only [eval, this]
    exact count_mono _ _ _ fun j => asB_mono (ih hp _ i)
  | prev a ih =>
    intro β i
    cases i with
    | zero => exact Or.inl rfl
    | succ j => exact ih hp β j
  | heldFor a ih => simp [Expr.plain] at hp
  | since ev =>
    intro β i
    simp only [eval]
    rcases R.since ev i with h | h <;> rw [h] <;> simp [Val.le]
  | text w =>
    intro β i
    exact val_mono (asB_mono (R.text i w))

/-! ### Where it is not monotone

Two behaviours are *not* monotone. They are conventions, not accidents; the
counterexamples make the assumption explicit. -/

/-- A model that knows nothing (a base for the examples). -/
def blank : Model :=
  { state := fun _ _ => .unk, next := fun _ _ => .unk, lanes := [], ends := fun _ => [], uses := [],
    time := fun _ => none, since := fun _ _ => none, isA := fun _ _ => false,
    param := fun _ => .unk, text := fun _ _ => .unk, ord := fun _ _ => none }

/-- A trace that names one more instance can change `all` from true to false: quantifiers range over the
instances of the trace. This is not a refinement (the lanes differ): adding an instance is a new question,
not more knowledge about the old one. -/
theorem universe_not_monotone :
    let φ := Expr.all "n" 1 (Expr.eq (Expr.var 0 ["n"] false) (Expr.const (.bool true)))
    let M : Model := { blank with lanes := [⟨0, ["a"]⟩], ends := fun _ => [1], isA := fun _ _ => true,
                                  state := fun _ l => if l.ns = ["a"] then .bool true else .bool false }
    let M' : Model := { M with lanes := [⟨0, ["a"]⟩, ⟨0, ["b"]⟩] }
    M.known 1 = ["a"] ∧ M'.known 1 = ["a", "b"] ∧
    eval M [] φ 0 = .bool true ∧ eval M' [] φ 0 = .bool false := by decide

/-- `heldFor` stops at an earlier step whose truth is unknown, as if it were false; learning that step was true
lengthens the stretch. So `heldFor(φ) < 5 s` can be true on partial information and false on complete information
(whereas `heldFor(φ) ≥ 5 s`, once true, stays true). `heldFor` is excluded from `Expr.plain`. -/
theorem heldFor_not_monotone :
    let φ := Expr.heldFor (Expr.eq (Expr.var 0 [] false) (Expr.const (.bool true)))
    let M : Model := { blank with state := fun i _ => if i = 0 then .unk else .bool true,
                                  time := fun i => if i = 0 then some 0 else some 5 }
    let M' : Model := { M with state := fun _ _ => .bool true }
    Refines M M' ∧ eval M [] φ 1 = .num 0 ∧ eval M' [] φ 1 = .num 5 := by
  intro φ M M'
  have hR : Refines M M' := by
    refine ⟨?_, ?_, ?_, ?_, rfl, rfl, rfl, rfl, ?_, ?_, rfl⟩
    · intro i l; by_cases h : i = 0 <;> simp [M, M', h, Val.le]
    · intro i l; simp [M, M', blank, Val.le]
    · intro i; by_cases h : i = 0 <;> simp [M, M', h]
    · intro ev i; simp [M, M', blank]
    · intro p; simp [M, M', blank, Val.le]
    · intro i w; simp [M, M', blank, Val.le]
  refine ⟨hR, ?_, ?_⟩
  · simp [φ, M, eval, readLane, eqV, Val.asB, Kl.val, back, blank]
    grind
  · simp [φ, M, M', eval, readLane, eqV, Val.asB, Kl.val, back, blank]
    grind

/-- Consequence of `eval_mono`: a value found on partial information is the value on complete information. -/
theorem known_stays {M M' : Model} (R : Refines M M') (e : Expr) (hp : e.plain = true) (β : Bindings) (i : Nat)
    (b : Bool) (h : eval M β e i = .bool b) : eval M' β e i = .bool b := by
  rcases eval_mono R e hp β i with h1 | h1 <;> simp_all

end Hazardfox
