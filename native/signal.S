// Created by anvex2012
// size_t vision_signal_batch(const pid_t *pids, size_t count, int signal)
//
// Invia lo stesso segnale a tutto l'elenco in un ciclo senza altre operazioni, così tra il
// primo e l'ultimo processo passa il minor tempo possibile. I pid <= 1 vengono sempre
// saltati: kill(0) e kill(-1) colpirebbero gruppi interi. Restituisce i segnali consegnati.
// macOS e Linux, ARM a 64 bit e x86-64. Windows usa il codice C++.

#if defined(__APPLE__)
# define BATCH _vision_signal_batch
# define KILL _kill
#elif defined(__aarch64__)
# define BATCH vision_signal_batch
# define KILL kill
#else
# define BATCH vision_signal_batch
# define KILL kill@PLT
#endif

    .text
    .globl BATCH
#if defined(__ELF__) && defined(__aarch64__)
    .type BATCH, %function
#elif defined(__ELF__)
    .type BATCH, @function
#endif

#if defined(__aarch64__) || defined(__arm64__)
    .p2align 2
BATCH:
    .cfi_startproc
    stp     x29, x30, [sp, #-48]!
    .cfi_def_cfa_offset 48
    .cfi_offset 29, -48
    .cfi_offset 30, -40
    mov     x29, sp
    stp     x19, x20, [sp, #16]
    .cfi_offset 19, -32
    .cfi_offset 20, -24
    stp     x21, x22, [sp, #32]
    .cfi_offset 21, -16
    .cfi_offset 22, -8
    mov     x19, x0             // elenco
    mov     x20, x1             // rimanenti
    mov     w21, w2             // segnale
    mov     x22, #0             // consegnati
1:  cbz     x20, 2f
    ldr     w0, [x19], #4
    sub     x20, x20, #1
    cmp     w0, #1
    b.le    1b
    mov     w1, w21
    bl      KILL
    cbnz    w0, 1b
    add     x22, x22, #1
    b       1b
2:  mov     x0, x22
    ldp     x21, x22, [sp, #32]
    ldp     x19, x20, [sp, #16]
    ldp     x29, x30, [sp], #48
    ret
    .cfi_endproc
#elif defined(__x86_64__)
    .p2align 4
BATCH:
    .cfi_startproc
    pushq   %rbx
    .cfi_adjust_cfa_offset 8
    .cfi_rel_offset %rbx, 0
    pushq   %r12
    .cfi_adjust_cfa_offset 8
    .cfi_rel_offset %r12, 0
    pushq   %r13
    .cfi_adjust_cfa_offset 8
    .cfi_rel_offset %r13, 0
    pushq   %r14
    .cfi_adjust_cfa_offset 8
    .cfi_rel_offset %r14, 0
    subq    $8, %rsp            // pila allineata a 16 byte per la chiamata
    .cfi_adjust_cfa_offset 8
    movq    %rdi, %rbx          // elenco
    movq    %rsi, %r12          // rimanenti
    movl    %edx, %r13d         // segnale
    xorl    %r14d, %r14d        // consegnati
1:  testq   %r12, %r12
    jz      2f
    movl    (%rbx), %edi
    addq    $4, %rbx
    decq    %r12
    cmpl    $1, %edi
    jle     1b
    movl    %r13d, %esi
    call    KILL
    testl   %eax, %eax
    jnz     1b
    incq    %r14
    jmp     1b
2:  movq    %r14, %rax
    addq    $8, %rsp
    .cfi_adjust_cfa_offset -8
    popq    %r14
    .cfi_adjust_cfa_offset -8
    popq    %r13
    .cfi_adjust_cfa_offset -8
    popq    %r12
    .cfi_adjust_cfa_offset -8
    popq    %rbx
    .cfi_adjust_cfa_offset -8
    ret
    .cfi_endproc
#endif

#if defined(__ELF__)
    .size BATCH, .-BATCH
    .section .note.GNU-stack,"",%progbits
#else
    .subsections_via_symbols
#endif
