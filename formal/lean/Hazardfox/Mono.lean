import Hazardfox.Derived

/-!
# Monotonicity: findings survive more knowledge

Refining a model (an unknown value becomes known) never changes a condition that already had a value:
if it was true or false it stays so. So a finding made on partial information (a condition true or false)
survives completing it; an unknown condition is not a finding at all.

It holds for every condition: `heldFor` is unknown while an earlier step could lengthen the stretch, and
`heldGe` (held for at least `d`) decides as soon as enough is known. The instances quantifiers range over are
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
  alive : M.alive = M'.alive
  aliveNext : M.aliveNext = M'.aliveNext
  isRel : M.isRel = M'.isRel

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

/-- The start of a stretch, once known, stays the same when more is known. -/
theorem back_mono {ev ev' : Nat → Kl} {t t' : Nat → Option Rat} (hev : ∀ j, Kl.le (ev j) (ev' j))
    (ht : ∀ j, t j = none ∨ t j = t' j) : ∀ j cur r, back ev t cur j = some r → back ev' t' cur j = some r := by
  intro j
  induction j with
  | zero => intro cur r h; simpa [back] using h
  | succ j ih =>
    intro cur r h
    unfold back at h ⊢
    rcases hev j with h1 | h1
    · rw [h1] at h; simp at h
    · rw [← h1]
      cases hj : ev j with
      | none => rw [hj] at h; simp at h
      | some b =>
        rw [hj] at h
        cases b
        · simpa using h
        · simp only at h ⊢
          rcases ht j with h2 | h2
          · rw [h2] at h; simp at h
          · rw [← h2]
            cases htj : t j with
            | none => rw [htj] at h; simp at h
            | some tj => rw [htj] at h; exact ih tj r h

theorem allTrue_mono {ev ev' : Nat → Kl} (hev : ∀ j, Kl.le (ev j) (ev' j)) {s i : Nat}
    (h : allTrue ev s i = true) : allTrue ev' s i = true := by
  simp only [allTrue, List.all_eq_true, List.mem_range, beq_iff_eq] at h ⊢
  intro k hk
  rcases hev (s + k) with h1 | h1
  · have := h k hk; rw [h1] at this; simp at this
  · rw [← h1]; exact h k hk

theorem noneFalse_back {ev ev' : Nat → Kl} (hev : ∀ j, Kl.le (ev j) (ev' j)) {s i : Nat}
    (h : noneFalse ev' s i = true) : noneFalse ev s i = true := by
  simp only [noneFalse, List.all_eq_true, List.mem_range, bne_iff_ne, ne_eq] at h ⊢
  intro k hk hf
  rcases hev (s + k) with h1 | h1
  · rw [h1] at hf; simp at hf
  · rw [hf] at h1; exact h k hk h1.symm

theorem allTrue_noneFalse {ev : Nat → Kl} {s i : Nat} (h : allTrue ev s i = true) : noneFalse ev s i = true := by
  simp only [allTrue, noneFalse, List.all_eq_true, List.mem_range, beq_iff_eq, bne_iff_ne, ne_eq] at h ⊢
  intro k hk hf; rw [h k hk] at hf; simp at hf

theorem allTrue_last {ev : Nat → Kl} {s i : Nat} (hs : s ≤ i) (h : allTrue ev s i = true) : ev i = some true := by
  simp only [allTrue, List.all_eq_true, List.mem_range, beq_iff_eq] at h
  have := h (i - s) (by omega)
  rwa [show s + (i - s) = i by omega] at this

/-- ``Held for at least `d`'' only gets more decided when more is known. -/
theorem heldGeV_mono {ev ev' : Nat → Kl} {t t' : Nat → Option Rat} (hev : ∀ j, Kl.le (ev j) (ev' j))
    (ht : ∀ j, t j = none ∨ t j = t' j) (d : Rat) (i : Nat) : heldGeV ev t d i ⊑ heldGeV ev' t' d i := by
  unfold heldGeV
  by_cases hd : d ≤ 0
  · simp [hd, Val.le]
  simp only [hd, if_false]
  by_cases hf : ev i = some false
  · have : ev' i = some false := by rcases hev i with h | h <;> simp_all
    simp [hf, this, Val.le]
  simp only [hf, if_false]
  cases hti : t i with
  | none => exact Or.inl rfl
  | some ti =>
    have hti' : t' i = some ti := by rcases ht i with h | h <;> simp_all
    simp only
    -- the stretch conditions in M carry over to M' (certain truth) and back (possible truth)
    have tr : ∀ s, sureFrom ev t d ti i s = true → sureFrom ev' t' d ti i s = true := by
      intro s hs
      simp only [sureFrom, Bool.and_eq_true] at hs ⊢
      refine ⟨allTrue_mono hev hs.1, ?_⟩
      rcases ht s with h | h
      · rw [h] at hs; simp at hs
      · rw [← h]; exact hs.2
    have may : ∀ s, mayFrom ev' t' d ti i s = true → mayFrom ev t d ti i s = true := by
      intro s hs
      simp only [mayFrom, Bool.and_eq_true] at hs ⊢
      refine ⟨noneFalse_back hev hs.1, ?_⟩
      rcases ht s with h | h
      · rw [h]
      · rw [h]; exact hs.2
    by_cases hT : (List.range (i + 1)).any (sureFrom ev t d ti i) = true
    · obtain ⟨s, hsr, hs⟩ := List.any_eq_true.mp hT
      have hs' := tr s hs
      have hlast : ev' i ≠ some false := by
        have := allTrue_last (Nat.lt_succ_iff.mp (List.mem_range.mp hsr)) (Bool.and_eq_true _ _ |>.mp (by simpa [sureFrom] using hs')).1
        simp [this]
      have hT' : (List.range (i + 1)).any (sureFrom ev' t' d ti i) = true :=
        List.any_eq_true.mpr ⟨s, hsr, hs'⟩
      rw [if_pos hT, if_neg hlast, hti']
      simp only
      rw [if_pos hT']
      exact Or.inr rfl
    · rw [if_neg hT]
      by_cases hM : (List.range (i + 1)).any (mayFrom ev t d ti i) = true
      · rw [if_pos hM]; exact Or.inl rfl
      · rw [if_neg hM]
        right
        by_cases hf' : ev' i = some false
        · rw [if_pos hf']
        have hT' : ¬ (List.range (i + 1)).any (sureFrom ev' t' d ti i) = true := by
          intro h
          obtain ⟨s, hsr, hs⟩ := List.any_eq_true.mp h
          apply hM
          refine List.any_eq_true.mpr ⟨s, hsr, may s ?_⟩
          simp only [sureFrom, mayFrom, Bool.and_eq_true] at hs ⊢
          refine ⟨allTrue_noneFalse hs.1, ?_⟩
          cases h2 : t' s with
          | none => rfl
          | some ts => rw [h2] at hs; exact hs.2
        have hM' : ¬ (List.range (i + 1)).any (mayFrom ev' t' d ti i) = true := by
          intro h
          obtain ⟨s, hsr, hs⟩ := List.any_eq_true.mp h
          exact hM (List.any_eq_true.mpr ⟨s, hsr, may s hs⟩)
        rw [if_neg hf', hti']
        simp only
        rw [if_neg hT', if_neg hM']

/-- The same trace has the same instances, whatever it knows about their values. -/
theorem Refines.known_eq {M M' : Model} (R : Refines M M') : M.known = M'.known := by
  funext e; simp only [Model.known, R.lanes, R.uses, R.ends, R.isA]

/-- **Monotonicity.** Refining the model refines every value: a known value stays, an unknown may become known. -/
theorem eval_mono {M M' : Model} (R : Refines M M') (e : Expr) :
    ∀ (β : Bindings) (i : Nat), eval M β e i ⊑ eval M' β e i := by
  induction e with
  | const v => intro β i; exact Or.inr rfl
  | var x ns p =>
    intro β i
    cases p <;> simp only [eval, readLane, R.alive, R.aliveNext, R.isRel, Bool.false_eq_true, if_false, if_true] <;> split
    · exact Or.inr rfl
    · exact R.state i _
    · exact Or.inr rfl
    · exact R.next i _
  | member n e p =>
    intro β i
    simp only [eval, R.known_eq, R.alive, R.aliveNext]; exact Or.inr rfl
  | name n => intro β i; exact Or.inr rfl
  | param p => intro β i; simpa [eval] using R.param p
  | add a b iha ihb | mul a b iha ihb | div a b iha ihb =>
    intro β i
    exact arith_mono _ (iha β i) (ihb β i)
  | eq a b iha ihb =>
    intro β i
    exact val_mono (eqV_mono (iha β i) (ihb β i))
  | lt a b iha ihb =>
    intro β i
    simp only [eval]; rw [← R.ord]; exact val_mono (ltV_mono (iha β i) (ihb β i))
  | not a ih =>
    intro β i
    exact val_mono (Kl.not_mono (asB_mono (ih β i)))
  | and a b iha ihb =>
    intro β i
    exact val_mono (Kl.and_mono (asB_mono (iha β i)) (asB_mono (ihb β i)))
  | ite c a b ihc iha ihb =>
    intro β i
    have hc := asB_mono (ihc β i)
    simp only [eval]
    rcases hc with hc | hc
    · rw [hc]; exact Or.inl rfl
    · rw [← hc]
      cases (eval M β c i).asB with
      | none => exact Or.inl rfl
      | some b => cases b
                  · exact ihb β i
                  · exact iha β i
  | some n e body ih =>
    intro β i
    have : candidates M e β i = candidates M' e β i := by unfold candidates; rw [R.known_eq, R.alive]
    simp only [eval, this]
    exact val_mono (Kl.orList_mono _ _ _ fun j => asB_mono (ih _ i))
  | count n e body ih =>
    intro β i
    have : candidates M e β i = candidates M' e β i := by unfold candidates; rw [R.known_eq, R.alive]
    simp only [eval, this]
    exact count_mono _ _ _ fun j => asB_mono (ih _ i)
  | prev a ih =>
    intro β i
    cases i with
    | zero => exact Or.inl rfl
    | succ j => exact ih β j
  | heldFor a ih =>
    intro β i
    simp only [eval]
    rcases asB_mono (ih β i) with h | h
    · rw [h]; exact Or.inl rfl
    · rw [← h]
      cases hb : (eval M β a i).asB with
      | none => exact Or.inl rfl
      | some b =>
        cases b
        · exact Or.inr rfl
        · rcases R.time i with ht | ht
          · simp only [ht]; exact Or.inl rfl
          · rw [← ht]
            cases hti : M.time i with
            | none => exact Or.inl rfl
            | some ti =>
              simp only
              cases hbk : back (fun j => (eval M β a j).asB) M.time ti i with
              | none => exact Or.inl rfl
              | some st =>
                rw [back_mono (fun j => asB_mono (ih β j)) R.time i ti st hbk]
                exact Or.inr rfl
  | heldGe a d iha ihd =>
    intro β i
    simp only [eval]
    rcases ihd β i with h | h
    · rw [h]; exact Or.inl rfl
    · rw [← h]
      split
      · exact heldGeV_mono (fun j => asB_mono (iha β j)) R.time _ _
      · exact Or.inl rfl
  | since ev =>
    intro β i
    simp only [eval]
    rcases R.since ev i with h | h <;> rw [h] <;> simp [Val.le]
  | text w =>
    intro β i
    exact val_mono (asB_mono (R.text i w))

/-! ### Where it is not monotone

One behaviour is *not* monotone, and it is a convention, not an accident; the counterexample makes the
assumption explicit. -/

/-- A model that knows nothing (a base for the examples). -/
def blank : Model :=
  { state := fun _ _ => .unk, next := fun _ _ => .unk, lanes := [], ends := fun _ => [], uses := [],
    time := fun _ => none, since := fun _ _ => none, isA := fun _ _ => false,
    param := fun _ => .unk, text := fun _ _ => .unk, ord := fun _ _ => none,
    alive := fun _ _ => true, aliveNext := fun _ _ => true, isRel := fun _ => false }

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

/-- Consequence of `eval_mono`: a value found on partial information is the value on complete information. -/
theorem known_stays {M M' : Model} (R : Refines M M') (e : Expr) (β : Bindings) (i : Nat)
    (b : Bool) (h : eval M β e i = .bool b) : eval M' β e i = .bool b := by
  rcases eval_mono R e β i with h1 | h1 <;> simp_all

end Hazardfox
