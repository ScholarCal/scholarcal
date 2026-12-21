export type EquationPaletteCategoryId =
  | 'basic'
  | 'greek'
  | 'operators'
  | 'relations'
  | 'arrows'
  | 'structures'

export interface EquationPaletteItem {
  id: string
  label: string
  preview: string
  latex: string
}

export interface EquationPaletteCategory {
  id: EquationPaletteCategoryId
  label: string
  items: readonly EquationPaletteItem[]
}

// MathLive's #? token creates an editable placeholder and moves the cursor to
// the first available slot after insertion. The labels use familiar Unicode
// forms so the palette remains legible before MathLive has finished loading.
export const EQUATION_PALETTE: readonly EquationPaletteCategory[] = [
  {
    id: 'basic',
    label: 'Basic',
    items: [
      { id: 'fraction', label: 'Fraction', preview: 'a⁄b', latex: String.raw`\frac{#?}{#?}` },
      { id: 'square', label: 'Square', preview: 'x²', latex: String.raw`x^{2}` },
      { id: 'power', label: 'Power', preview: 'xⁿ', latex: String.raw`x^{#?}` },
      { id: 'subscript', label: 'Subscript', preview: 'xₙ', latex: String.raw`x_{#?}` },
      { id: 'square-root', label: 'Square root', preview: '√x', latex: String.raw`\sqrt{#?}` },
      { id: 'nth-root', label: 'Nth root', preview: 'ⁿ√x', latex: String.raw`\sqrt[#?]{#?}` },
      { id: 'parentheses', label: 'Parentheses', preview: '(x)', latex: String.raw`\left(#?\right)` },
      { id: 'brackets', label: 'Brackets', preview: '[x]', latex: String.raw`\left[#?\right]` },
      { id: 'absolute-value', label: 'Absolute value', preview: '|x|', latex: String.raw`\left|#?\right|` },
      { id: 'function', label: 'Function', preview: 'f(x)', latex: String.raw`f\left(#?\right)` },
      { id: 'plus-minus', label: 'Plus or minus', preview: '±', latex: String.raw`\pm` },
      { id: 'infinity', label: 'Infinity', preview: '∞', latex: String.raw`\infty` },
    ],
  },
  {
    id: 'greek',
    label: 'Greek',
    items: [
      { id: 'alpha', label: 'Alpha', preview: 'α', latex: String.raw`\alpha` },
      { id: 'beta', label: 'Beta', preview: 'β', latex: String.raw`\beta` },
      { id: 'gamma', label: 'Gamma', preview: 'γ', latex: String.raw`\gamma` },
      { id: 'delta', label: 'Delta', preview: 'δ', latex: String.raw`\delta` },
      { id: 'epsilon', label: 'Epsilon', preview: 'ε', latex: String.raw`\varepsilon` },
      { id: 'theta', label: 'Theta', preview: 'θ', latex: String.raw`\theta` },
      { id: 'lambda', label: 'Lambda', preview: 'λ', latex: String.raw`\lambda` },
      { id: 'mu', label: 'Mu', preview: 'μ', latex: String.raw`\mu` },
      { id: 'pi', label: 'Pi', preview: 'π', latex: String.raw`\pi` },
      { id: 'rho', label: 'Rho', preview: 'ρ', latex: String.raw`\rho` },
      { id: 'sigma', label: 'Sigma', preview: 'σ', latex: String.raw`\sigma` },
      { id: 'tau', label: 'Tau', preview: 'τ', latex: String.raw`\tau` },
      { id: 'phi', label: 'Phi', preview: 'φ', latex: String.raw`\varphi` },
      { id: 'omega', label: 'Omega', preview: 'ω', latex: String.raw`\omega` },
      { id: 'capital-delta', label: 'Capital Delta', preview: 'Δ', latex: String.raw`\Delta` },
      { id: 'capital-theta', label: 'Capital Theta', preview: 'Θ', latex: String.raw`\Theta` },
      { id: 'capital-sigma', label: 'Capital Sigma', preview: 'Σ', latex: String.raw`\Sigma` },
      { id: 'capital-omega', label: 'Capital Omega', preview: 'Ω', latex: String.raw`\Omega` },
    ],
  },
  {
    id: 'operators',
    label: 'Operators',
    items: [
      { id: 'multiply', label: 'Multiply', preview: '×', latex: String.raw`\times` },
      { id: 'divide', label: 'Divide', preview: '÷', latex: String.raw`\div` },
      { id: 'dot-product', label: 'Dot product', preview: '⋅', latex: String.raw`\cdot` },
      { id: 'asterisk', label: 'Asterisk operator', preview: '∗', latex: String.raw`\ast` },
      { id: 'sum', label: 'Sum', preview: 'Σ', latex: String.raw`\sum_{#?}^{#?}#?` },
      { id: 'product', label: 'Product', preview: 'Π', latex: String.raw`\prod_{#?}^{#?}#?` },
      { id: 'integral', label: 'Integral', preview: '∫', latex: String.raw`\int #?\,\mathrm{d}#?` },
      { id: 'definite-integral', label: 'Definite integral', preview: '∫ᵇₐ', latex: String.raw`\int_{#?}^{#?}#?\,\mathrm{d}#?` },
      { id: 'double-integral', label: 'Double integral', preview: '∬', latex: String.raw`\iint #?\,\mathrm{d}#?` },
      { id: 'contour-integral', label: 'Contour integral', preview: '∮', latex: String.raw`\oint #?\,\mathrm{d}#?` },
      { id: 'limit', label: 'Limit', preview: 'lim', latex: String.raw`\lim_{#?\to#?}#?` },
      { id: 'derivative', label: 'Derivative', preview: 'd⁄dx', latex: String.raw`\frac{\mathrm{d}}{\mathrm{d}#?}#?` },
      { id: 'partial', label: 'Partial derivative', preview: '∂', latex: String.raw`\frac{\partial #?}{\partial #?}` },
      { id: 'modulo', label: 'Modulo', preview: 'mod', latex: String.raw`\bmod #?` },
    ],
  },
  {
    id: 'relations',
    label: 'Relations',
    items: [
      { id: 'equals', label: 'Equals', preview: '=', latex: '=' },
      { id: 'not-equal', label: 'Not equal', preview: '≠', latex: String.raw`\ne` },
      { id: 'approximately', label: 'Approximately equal', preview: '≈', latex: String.raw`\approx` },
      { id: 'equivalent', label: 'Equivalent', preview: '≡', latex: String.raw`\equiv` },
      { id: 'less-than', label: 'Less than', preview: '<', latex: '<' },
      { id: 'greater-than', label: 'Greater than', preview: '>', latex: '>' },
      { id: 'less-or-equal', label: 'Less than or equal', preview: '≤', latex: String.raw`\le` },
      { id: 'greater-or-equal', label: 'Greater than or equal', preview: '≥', latex: String.raw`\ge` },
      { id: 'proportional', label: 'Proportional to', preview: '∝', latex: String.raw`\propto` },
      { id: 'similar', label: 'Similar to', preview: '∼', latex: String.raw`\sim` },
      { id: 'element-of', label: 'Element of', preview: '∈', latex: String.raw`\in` },
      { id: 'not-element-of', label: 'Not an element of', preview: '∉', latex: String.raw`\notin` },
      { id: 'subset', label: 'Subset', preview: '⊂', latex: String.raw`\subset` },
      { id: 'subset-or-equal', label: 'Subset or equal', preview: '⊆', latex: String.raw`\subseteq` },
      { id: 'superset', label: 'Superset', preview: '⊃', latex: String.raw`\supset` },
      { id: 'superset-or-equal', label: 'Superset or equal', preview: '⊇', latex: String.raw`\supseteq` },
    ],
  },
  {
    id: 'arrows',
    label: 'Arrows',
    items: [
      { id: 'right-arrow', label: 'Right arrow', preview: '→', latex: String.raw`\rightarrow` },
      { id: 'left-arrow', label: 'Left arrow', preview: '←', latex: String.raw`\leftarrow` },
      { id: 'up-arrow', label: 'Up arrow', preview: '↑', latex: String.raw`\uparrow` },
      { id: 'down-arrow', label: 'Down arrow', preview: '↓', latex: String.raw`\downarrow` },
      { id: 'left-right-arrow', label: 'Left and right arrow', preview: '↔', latex: String.raw`\leftrightarrow` },
      { id: 'double-right-arrow', label: 'Implies', preview: '⇒', latex: String.raw`\Rightarrow` },
      { id: 'double-left-arrow', label: 'Is implied by', preview: '⇐', latex: String.raw`\Leftarrow` },
      { id: 'double-left-right-arrow', label: 'If and only if', preview: '⇔', latex: String.raw`\Leftrightarrow` },
      { id: 'mapsto', label: 'Maps to', preview: '↦', latex: String.raw`\mapsto` },
      { id: 'long-right-arrow', label: 'Long right arrow', preview: '⟶', latex: String.raw`\longrightarrow` },
      { id: 'vector-arrow', label: 'Vector arrow', preview: 'x⃗', latex: String.raw`\vec{#?}` },
      { id: 'harpoon', label: 'Right harpoon', preview: '⇀', latex: String.raw`\rightharpoonup` },
    ],
  },
  {
    id: 'structures',
    label: 'Structures / Misc',
    items: [
      { id: 'binomial', label: 'Binomial coefficient', preview: '(ⁿₖ)', latex: String.raw`\binom{#?}{#?}` },
      { id: 'matrix-two', label: 'Two by two matrix', preview: '[a b]', latex: String.raw`\begin{bmatrix}#? & #? \\ #? & #?\end{bmatrix}` },
      { id: 'parenthesized-matrix', label: 'Parenthesized matrix', preview: '(a b)', latex: String.raw`\begin{pmatrix}#? & #? \\ #? & #?\end{pmatrix}` },
      { id: 'cases', label: 'Piecewise cases', preview: '{ f(x)', latex: String.raw`\begin{cases}#? & #? \\ #? & #?\end{cases}` },
      { id: 'set', label: 'Set', preview: '{x}', latex: String.raw`\left\{#?\right\}` },
      { id: 'norm', label: 'Norm', preview: '‖x‖', latex: String.raw`\left\lVert#?\right\rVert` },
      { id: 'floor', label: 'Floor', preview: '⌊x⌋', latex: String.raw`\left\lfloor#?\right\rfloor` },
      { id: 'ceiling', label: 'Ceiling', preview: '⌈x⌉', latex: String.raw`\left\lceil#?\right\rceil` },
      { id: 'overline', label: 'Overline', preview: 'x̅', latex: String.raw`\overline{#?}` },
      { id: 'hat', label: 'Hat', preview: 'x̂', latex: String.raw`\hat{#?}` },
      { id: 'nabla', label: 'Nabla', preview: '∇', latex: String.raw`\nabla` },
      { id: 'forall', label: 'For all', preview: '∀', latex: String.raw`\forall` },
      { id: 'exists', label: 'There exists', preview: '∃', latex: String.raw`\exists` },
      { id: 'real-numbers', label: 'Real numbers', preview: 'ℝ', latex: String.raw`\mathbb{R}` },
      { id: 'integers', label: 'Integers', preview: 'ℤ', latex: String.raw`\mathbb{Z}` },
      { id: 'complex-numbers', label: 'Complex numbers', preview: 'ℂ', latex: String.raw`\mathbb{C}` },
    ],
  },
] as const

export function equationTemplateForRawLatex(template: string): string {
  return template.replaceAll('#@', '').replaceAll('#?', '{}')
}
