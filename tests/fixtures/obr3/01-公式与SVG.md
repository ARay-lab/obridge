# 公式与 SVG

开头文字，行内 $E=mc^2$，以及 $\frac{a+b}{c}$；行内应跟随正文而不是独占一行。

$$
\int_0^1 x^2\,dx=\frac{1}{3}
$$

$$
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
\begin{bmatrix}x\\y\end{bmatrix}
$$

显式 AsciiMath（默认仍 LaTeX）：

```asciimath
sum_(n=1)^oo 1/n^2 = pi^2/6
```

代码里的字面量 `$x^2$` 不应渲染；价格 \$10 保持文字。

行内 SVG：<svg xmlns="http://www.w3.org/2000/svg" width="80" height="24" viewBox="0 0 80 24"><rect width="80" height="24" rx="4" fill="#245e86"/><text x="40" y="17" text-anchor="middle" font-size="14" fill="white">行内 SVG</text></svg> 后续正文。

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="480" height="100" viewBox="0 0 480 100"><rect width="480" height="100" rx="10" fill="#e9f2fa"/><circle cx="55" cy="50" r="25" fill="#245e86"/><text x="100" y="58" font-size="22" fill="#222">本地块 SVG · 完整可见</text></svg>
```

![[子目录/嵌入公式]]

END-FORMULA
