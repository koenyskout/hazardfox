import Hazardfox.Commute

/-!
# Soundness and uniqueness results for the analyses

* `rows_unique`: a postcondition of defining rows in dependency order determines the new state.
* `impossible_sound`: the `uca-impossible` check.
* `reach_mono_laws`: adding laws can only hide hazards (the review rule "a too-strong law hides findings").
-/
namespace Hazardfox

/-! ## A postcondition determines the new state -/

/-- A defining row `x' = e` that holds fixes the new value to the (known) value of `e`. -/
theorem row_val (M : Model) (β : Bindings) (i x : Nat) (e : Expr)
    (h : eval M β (Row.assign x [] e).toExpr i = .bool true) :
    M.next i ⟨x, []⟩ = eval M β e i ∧ eval M β e i ≠ .unk := by
  have h' : (eqV (readLane M i x [] β true) (eval M β e i)).val = .bool true := h
  have hr : readLane M i x [] β true = M.next i ⟨x, []⟩ := by simp [readLane]
  rw [hr] at h'
  revert h'
  generalize M.next i ⟨x, []⟩ = a
  generalize eval M β e i = b
  cases a <;> cases b <;> simp [eqV, Kl.val]

/-- Rows `x' = e` given in dependency order: each right-hand side is flat, and reads new values only of
variables defined by earlier rows (`done`). -/
def Ordered : List Nat → List (Nat × Expr) → Prop
  | _, [] => True
  | done, (x, e) :: rest => e.flat = true ∧ (∀ y ∈ e.rd true, y ∈ done) ∧ Ordered (x :: done) rest

/-- **Unique solution.** Two new states that satisfy the same ordered defining rows, over the same old state,
agree on every defined variable. (This is why `applyPost` can compute the new state row by row.) -/
theorem rows_unique {M M' : Model} (hlane : M.state = M'.state)
    (hr : M.known = M'.known ∧ M.rel = M'.rel ∧ M.param = M'.param ∧ M.text = M'.text ∧ M.ord = M'.ord)
    (β : Bindings) (i : Nat) :
    ∀ (rows : List (Nat × Expr)) (done : List Nat), Ordered done rows →
      (∀ y ∈ done, M.next i ⟨y, []⟩ = M'.next i ⟨y, []⟩) →
      (∀ r ∈ rows, eval M β (Row.assign r.1 [] r.2).toExpr i = .bool true) →
      (∀ r ∈ rows, eval M' β (Row.assign r.1 [] r.2).toExpr i = .bool true) →
      ∀ y ∈ done ++ rows.map (·.1), M.next i ⟨y, []⟩ = M'.next i ⟨y, []⟩ := by
  intro rows
  induction rows with
  | nil => intro done _ hd _ _ y hy; simpa using hd y (by simpa using hy)
  | cons r rows ih =>
    intro done hord hd h1 h2
    obtain ⟨x, e⟩ := r
    obtain ⟨hf, hdep, hrest⟩ := hord
    have e1 := row_val M β i x e (h1 (x, e) (by simp))
    have e2 := row_val M' β i x e (h2 (x, e) (by simp))
    have hev : eval M β e i = eval M' β e i :=
      eval_congr e hf i (fun y h => by rw [hlane]) (fun y h => hd y (hdep y h)) hr β
    have hx : M.next i ⟨x, []⟩ = M'.next i ⟨x, []⟩ := by rw [e1.1, e2.1, hev]
    have := ih (x :: done) hrest (by
        intro y hy; rcases List.mem_cons.1 hy with rfl | hy
        · exact hx
        · exact hd y hy) (fun r hr => h1 r (by simp [hr])) (fun r hr => h2 r (by simp [hr]))
    intro y hy
    apply this
    simp only [List.mem_append, List.mem_map, List.mem_cons] at hy ⊢
    rcases hy with hy | ⟨r, hr', rfl⟩
    · exact Or.inl (Or.inr hy)
    · rcases hr' with rfl | hr'
      · exact Or.inl (Or.inl rfl)
      · exact Or.inr ⟨r, hr', rfl⟩

/-! ## `uca-impossible` -/

/-- `a` is a conjunct of `e`: the certain conjuncts the check collects. -/
inductive Conj : Expr → Expr → Prop
  | refl (e) : Conj e e
  | left {l r a} : Conj l a → Conj (.and l r) a
  | right {l r a} : Conj r a → Conj (.and l r) a

theorem and_true_both {M : Model} {β : Bindings} {i : Nat} {l r : Expr}
    (h : eval M β (.and l r) i = .bool true) : eval M β l i = .bool true ∧ eval M β r i = .bool true := by
  simp only [eval] at h
  have key : ∀ v : Val, v.asB = some true → v = .bool true := by
    intro v hv; cases v <;> simp_all [Val.asB]
  generalize (eval M β l i) = a at *
  generalize (eval M β r i) = b at *
  rcases a with _ | ⟨_ | _⟩ | _ | _ <;> rcases b with _ | ⟨_ | _⟩ | _ | _ <;> simp_all [Val.asB, Kl.and, Kl.val]

theorem Conj.holds {M : Model} {β : Bindings} {i : Nat} {e a : Expr} (h : Conj e a)
    (he : eval M β e i = .bool true) : eval M β a i = .bool true := by
  induction h with
  | refl => exact he
  | left _ ih => exact ih (and_true_both he).1
  | right _ ih => exact ih (and_true_both he).2

/-- **Soundness of `uca-impossible`.** If a conjunct of the context requires a variable to be `c` and a
conjunct of the precondition requires it to be a different known value `d`, no state satisfies both: the
UCA provides an action whose operation cannot occur. (Incomplete by design: only certain conjuncts of
single-valued variables are collected, and no solver is called.) -/
theorem impossible_sound (M : Model) (β : Bindings) (i x : Nat) (ctx pre : Expr) (c d : Val)
    (hc : Conj ctx (.eq (.var x [] false) (.const c))) (hd : Conj pre (.eq (.var x [] false) (.const d)))
    (hcd : c ≠ d) (hc0 : c ≠ .unk) (hd0 : d ≠ .unk) :
    ¬ (eval M β ctx i = .bool true ∧ eval M β pre i = .bool true) := by
  rintro ⟨h1, h2⟩
  have a1 := hc.holds h1
  have a2 := hd.holds h2
  simp only [eval, readLane, List.map_nil, List.any_nil, Bool.and_false, and_false, if_false] at a1 a2
  revert a1 a2
  generalize M.state i ⟨x, []⟩ = v
  cases v <;> cases c <;> cases d <;> simp_all [eqV, Kl.val]

/-! ## Laws can only hide findings

`Reach` is the set of states reachable from the initial ones by operation steps, every state satisfying the
laws. Without laws every reachable state of the lawful system is still reachable. -/

section
variable (init : State → Prop) (step : State → State → Prop)

inductive Reach (law : State → Prop) : State → Prop
  | start {s} : init s → law s → Reach law s
  | next {s s'} : Reach law s → step s s' → law s' → Reach law s'

/-- A hazard reachable with laws is reachable without them; so a law that is too strong makes findings
disappear (it never creates them). -/
theorem reach_mono_laws {law : State → Prop} {s : State} (h : Reach init step law s) :
    Reach init step (fun _ => True) s := by
  induction h with
  | start hi _ => exact .start hi trivial
  | next _ hs _ ih => exact .next ih hs trivial

/-- More laws, fewer reachable states. -/
theorem reach_anti {l1 l2 : State → Prop} (h12 : ∀ s, l2 s → l1 s) {s : State} (h : Reach init step l2 s) :
    Reach init step l1 s := by
  induction h with
  | start hi hl => exact .start hi (h12 _ hl)
  | next _ hs hl ih => exact .next ih hs (h12 _ hl)
end

end Hazardfox
