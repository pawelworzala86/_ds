export function getGCRuntime(hasBackgroundThreads:boolean):string{
    const backgroundThreadCheck = hasBackgroundThreads
        ? [
            'cmp qword [__ds_active_threads], 0',
            'jne __ds_gc_collect_deferred'
        ].join('\n')
        : ''
    return `
proc __ds_gc_lock_enter
    lea rcx, [__ds_gc_lock]
    sub rsp, 40
    call [AcquireSRWLockExclusive]
    add rsp, 40
    ret
endp

proc __ds_gc_lock_leave
    lea rcx, [__ds_gc_lock]
    sub rsp, 40
    call [ReleaseSRWLockExclusive]
    add rsp, 40
    ret
endp

proc __ds_gc_mark_candidate
    local __ds_gc_candidate dq 0
    local __ds_gc_record dq 0
    local __ds_gc_bucket_slot dq 0
    mov [__ds_gc_candidate], rcx
    mov rax, rcx
    shr rax, 4
    mov rdx, rax
    shr rdx, 12
    shl rdx, 12
    sub rax, rdx
    shl rax, 3
    lea rdx, [__ds_gc_buckets]
    add rdx, rax
    mov [__ds_gc_bucket_slot], rdx
__ds_gc_mark_candidate_bucket_loop:
    mov rdx, [__ds_gc_bucket_slot]
    mov rdx, [rdx]
    test rdx, rdx
    jz __ds_gc_mark_candidate_interior_start
    mov rcx, [__ds_gc_candidate]
    cmp rcx, [rdx]
    jne __ds_gc_mark_candidate_bucket_next
    mov [__ds_gc_record], rdx
    jmp __ds_gc_mark_candidate_found
__ds_gc_mark_candidate_bucket_next:
    lea rax, [rdx+32]
    mov [__ds_gc_bucket_slot], rax
    jmp __ds_gc_mark_candidate_bucket_loop
__ds_gc_mark_candidate_interior_start:
    mov rcx, [__ds_gc_candidate]
    cmp rcx, [__ds_gc_min]
    jb __ds_gc_mark_candidate_done
    cmp rcx, [__ds_gc_max]
    jnb __ds_gc_mark_candidate_done
    mov rax, [__ds_gc_head]
    mov [__ds_gc_record], rax
__ds_gc_mark_candidate_loop:
    mov rdx, [__ds_gc_record]
    test rdx, rdx
    jz __ds_gc_mark_candidate_done
    mov r8, [rdx]
    mov rcx, [__ds_gc_candidate]
    cmp rcx, r8
    jb __ds_gc_mark_candidate_next
    mov r9, r8
    add r9, [rdx+8]
    cmp rcx, r9
    jnb __ds_gc_mark_candidate_next
__ds_gc_mark_candidate_found:
    mov rdx, [__ds_gc_record]
    cmp qword [rdx+16], 0
    jne __ds_gc_mark_candidate_done
    mov qword [rdx+16], 1
    mov qword [__ds_gc_changed], 1
    jmp __ds_gc_mark_candidate_done
__ds_gc_mark_candidate_next:
    mov rax, [rdx+24]
    mov [__ds_gc_record], rax
    jmp __ds_gc_mark_candidate_loop
__ds_gc_mark_candidate_done:
    ret
endp

proc __ds_gc_hash
    local __ds_gc_hash_record dq 0
    local __ds_gc_hash_pointer dq 0
    local __ds_gc_hash_slot dq 0
    mov [__ds_gc_hash_record], rcx
    mov rax, [rcx]
    mov [__ds_gc_hash_pointer], rax
    shr rax, 4
    mov rdx, rax
    shr rdx, 12
    shl rdx, 12
    sub rax, rdx
    shl rax, 3
    lea rdx, [__ds_gc_buckets]
    add rdx, rax
    mov [__ds_gc_hash_slot], rdx
    mov rdx, [rdx]
    mov rcx, [__ds_gc_hash_record]
    mov [rcx+32], rdx
    mov rdx, [__ds_gc_hash_slot]
    mov [rdx], rcx
    mov rax, [__ds_gc_hash_pointer]
    cmp qword [__ds_gc_min], 0
    jne __ds_gc_hash_update_min
    mov [__ds_gc_min], rax
__ds_gc_hash_update_min:
    cmp rax, [__ds_gc_min]
    jnb __ds_gc_hash_update_max
    mov [__ds_gc_min], rax
__ds_gc_hash_update_max:
    mov rdx, [__ds_gc_hash_record]
    mov rax, [rdx]
    add rax, [rdx+8]
    cmp rax, [__ds_gc_max]
    jbe __ds_gc_hash_done
    mov [__ds_gc_max], rax
__ds_gc_hash_done:
    ret
endp

proc __ds_gc_unhash
    local __ds_gc_unhash_record dq 0
    local __ds_gc_unhash_slot dq 0
    mov [__ds_gc_unhash_record], rcx
    mov rax, [rcx]
    shr rax, 4
    mov rdx, rax
    shr rdx, 12
    shl rdx, 12
    sub rax, rdx
    shl rax, 3
    lea rdx, [__ds_gc_buckets]
    add rdx, rax
    mov [__ds_gc_unhash_slot], rdx
__ds_gc_unhash_loop:
    mov rdx, [__ds_gc_unhash_slot]
    mov rax, [rdx]
    test rax, rax
    jz __ds_gc_unhash_done
    cmp rax, [__ds_gc_unhash_record]
    je __ds_gc_unhash_found
    lea rax, [rax+32]
    mov [__ds_gc_unhash_slot], rax
    jmp __ds_gc_unhash_loop
__ds_gc_unhash_found:
    mov rdx, [__ds_gc_unhash_record]
    mov rax, [rdx+32]
    mov rdx, [__ds_gc_unhash_slot]
    mov [rdx], rax
__ds_gc_unhash_done:
    ret
endp

proc __ds_gc_collect
    local __ds_gc_static_cursor dq 0
    local __ds_gc_static_limit dq 0
    local __ds_gc_stack_cursor dq 0
    local __ds_gc_stack_end dq 0
    local __ds_gc_stack_limit dq 0
    local __ds_gc_record dq 0
    local __ds_gc_scan_cursor dq 0
    local __ds_gc_scan_end dq 0
    local __ds_gc_previous dq 0
    local __ds_gc_next dq 0
    local __ds_gc_size dq 0
    local __ds_gc_saved_rax dq 0
    local __ds_gc_saved_rcx dq 0
    local __ds_gc_saved_rdx dq 0
    local __ds_gc_saved_rbx dq 0
    local __ds_gc_saved_rsi dq 0
    local __ds_gc_saved_rdi dq 0
    local __ds_gc_saved_r8 dq 0
    local __ds_gc_saved_r9 dq 0
    local __ds_gc_saved_r10 dq 0
    local __ds_gc_saved_r11 dq 0
    local __ds_gc_saved_r12 dq 0
    local __ds_gc_saved_r13 dq 0
    local __ds_gc_saved_r14 dq 0
    local __ds_gc_saved_r15 dq 0
    mov [__ds_gc_saved_rax], rax
    mov [__ds_gc_saved_rcx], rcx
    mov [__ds_gc_saved_rdx], rdx
    mov [__ds_gc_saved_rbx], rbx
    mov [__ds_gc_saved_rsi], rsi
    mov [__ds_gc_saved_rdi], rdi
    mov [__ds_gc_saved_r8], r8
    mov [__ds_gc_saved_r9], r9
    mov [__ds_gc_saved_r10], r10
    mov [__ds_gc_saved_r11], r11
    mov [__ds_gc_saved_r12], r12
    mov [__ds_gc_saved_r13], r13
    mov [__ds_gc_saved_r14], r14
    mov [__ds_gc_saved_r15], r15
    lea rax, [__ds_gc_static_begin]
    mov [__ds_gc_static_cursor], rax
    lea rax, [__ds_gc_static_end]
    mov [__ds_gc_static_limit], rax
    mov rax, rsp
    mov [__ds_gc_stack_cursor], rax
    lea rcx, [__ds_gc_stack_limit]
    lea rdx, [__ds_gc_stack_end]
    sub rsp, 40
    call [GetCurrentThreadStackLimits]
    add rsp, 40
__ds_gc_mark_static_loop:
    mov rax, [__ds_gc_static_cursor]
    add rax, 8
    cmp rax, [__ds_gc_static_limit]
    ja __ds_gc_mark_stack_start
    mov rax, [__ds_gc_static_cursor]
    mov rcx, [rax]
    sub rsp, 40
    call __ds_gc_mark_candidate
    add rsp, 40
    inc qword [__ds_gc_static_cursor]
    jmp __ds_gc_mark_static_loop
__ds_gc_mark_stack_start:
    mov qword [__ds_gc_stack_cursor], rsp
__ds_gc_mark_stack_loop:
    mov rax, [__ds_gc_stack_cursor]
    cmp rax, [__ds_gc_stack_end]
    jnb __ds_gc_mark_heap_start
    mov rcx, [rax]
    sub rsp, 40
    call __ds_gc_mark_candidate
    add rsp, 40
    add qword [__ds_gc_stack_cursor], 8
    jmp __ds_gc_mark_stack_loop
__ds_gc_mark_heap_start:
    mov qword [__ds_gc_changed], 0
    mov rax, [__ds_gc_head]
    mov [__ds_gc_record], rax
__ds_gc_mark_heap_loop:
    mov rdx, [__ds_gc_record]
    test rdx, rdx
    jz __ds_gc_mark_heap_round_done
    cmp qword [rdx+16], 0
    je __ds_gc_mark_heap_next
    mov rax, [rdx]
    mov [__ds_gc_scan_cursor], rax
    add rax, [rdx+8]
    mov [__ds_gc_scan_end], rax
__ds_gc_scan_block_loop:
    mov rax, [__ds_gc_scan_cursor]
    add rax, 8
    cmp rax, [__ds_gc_scan_end]
    ja __ds_gc_mark_heap_next
    mov rax, [__ds_gc_scan_cursor]
    mov rcx, [rax]
    sub rsp, 40
    call __ds_gc_mark_candidate
    add rsp, 40
    add qword [__ds_gc_scan_cursor], 8
    jmp __ds_gc_scan_block_loop
__ds_gc_mark_heap_next:
    mov rdx, [__ds_gc_record]
    mov rax, [rdx+24]
    mov [__ds_gc_record], rax
    jmp __ds_gc_mark_heap_loop
__ds_gc_mark_heap_round_done:
    cmp qword [__ds_gc_changed], 0
    jne __ds_gc_mark_heap_again
    jmp __ds_gc_sweep_start
__ds_gc_mark_heap_again:
    mov qword [__ds_gc_changed], 0
    mov rax, [__ds_gc_head]
    mov [__ds_gc_record], rax
    jmp __ds_gc_mark_heap_loop
__ds_gc_sweep_start:
    mov qword [__ds_gc_previous], 0
    mov rax, [__ds_gc_head]
    mov [__ds_gc_record], rax
__ds_gc_sweep_loop:
    mov rdx, [__ds_gc_record]
    test rdx, rdx
    jz __ds_gc_sweep_done
    mov rax, [rdx+24]
    mov [__ds_gc_next], rax
    cmp qword [rdx+16], 0
    jne __ds_gc_keep_record
    mov rax, [rdx+8]
    mov [__ds_gc_size], rax
    mov rcx, [rdx]
    sub rsp, 40
    call [free]
    add rsp, 40
    mov rcx, [__ds_gc_record]
    cmp qword [__ds_gc_previous], 0
    jne __ds_gc_unlink_after_previous
    mov rax, [__ds_gc_next]
    mov [__ds_gc_head], rax
    jmp __ds_gc_unlink_done
__ds_gc_unlink_after_previous:
    mov rdx, [__ds_gc_previous]
    mov rax, [__ds_gc_next]
    mov [rdx+24], rax
__ds_gc_unlink_done:
    mov rax, [__ds_gc_total]
    sub rax, [__ds_gc_size]
    sub rax, 40
    mov [__ds_gc_total], rax
    mov rcx, [__ds_gc_record]
    sub rsp, 40
    call __ds_gc_unhash
    add rsp, 40
    sub rsp, 40
    call [free]
    add rsp, 40
    jmp __ds_gc_sweep_next
__ds_gc_keep_record:
    mov qword [rdx+16], 0
    mov rax, [__ds_gc_record]
    mov [__ds_gc_previous], rax
__ds_gc_sweep_next:
    mov rax, [__ds_gc_next]
    mov [__ds_gc_record], rax
    jmp __ds_gc_sweep_loop
__ds_gc_sweep_done:
    mov rax, [__ds_gc_total]
    shl rax, 1
    cmp rax, 1048576
    jnb __ds_gc_threshold_ready
    mov rax, 1048576
__ds_gc_threshold_ready:
    mov [__ds_gc_threshold], rax
    ret
endp

proc __ds_gc_maybe_collect
    ${backgroundThreadCheck}
    cmp qword [__ds_gc_total], 1048576
    jb __ds_gc_collect_deferred
    mov rax, [__ds_gc_total]
    cmp rax, [__ds_gc_threshold]
    jb __ds_gc_collect_deferred
    sub rsp, 40
    call __ds_gc_collect
    add rsp, 40
__ds_gc_collect_deferred:
    ret
endp

proc __ds_gc_register
    local __ds_gc_register_pointer dq 0
    local __ds_gc_register_size dq 0
    local __ds_gc_register_record dq 0
    mov [__ds_gc_register_pointer], rcx
    mov [__ds_gc_register_size], rdx
    mov rcx, 40
    sub rsp, 40
    call [malloc]
    add rsp, 40
    test rax, rax
    jz __ds_gc_register_failed
    mov [__ds_gc_register_record], rax
    mov rdx, [__ds_gc_register_pointer]
    mov [rax], rdx
    mov rdx, [__ds_gc_register_size]
    mov [rax+8], rdx
    mov qword [rax+16], 0
    mov rdx, [__ds_gc_head]
    mov [rax+24], rdx
    mov [__ds_gc_head], rax
    mov rdx, [__ds_gc_register_size]
    add rdx, 40
    add [__ds_gc_total], rdx
    mov rcx, [__ds_gc_register_record]
    sub rsp, 40
    call __ds_gc_hash
    add rsp, 40
    mov rax, 1
    ret
__ds_gc_register_failed:
    xor eax, eax
    ret
endp

proc __ds_gc_alloc
    local __ds_gc_alloc_size dq 0
    local __ds_gc_alloc_pointer dq 0
    local __ds_gc_alloc_result dq 0
    mov [__ds_gc_alloc_size], rcx
    sub rsp, 40
    call __ds_gc_lock_enter
    add rsp, 40
    sub rsp, 40
    call __ds_gc_maybe_collect
    add rsp, 40
    mov rcx, [__ds_gc_alloc_size]
    sub rsp, 40
    call [malloc]
    add rsp, 40
    test rax, rax
    jz __ds_gc_alloc_done
    mov [__ds_gc_alloc_pointer], rax
    mov rcx, rax
    mov rdx, [__ds_gc_alloc_size]
    sub rsp, 40
    call __ds_gc_register
    add rsp, 40
    test rax, rax
    jnz __ds_gc_alloc_registered
    mov rcx, [__ds_gc_alloc_pointer]
    sub rsp, 40
    call [free]
    add rsp, 40
    mov qword [__ds_gc_alloc_pointer], 0
__ds_gc_alloc_registered:
    mov rax, [__ds_gc_alloc_pointer]
__ds_gc_alloc_done:
    mov [__ds_gc_alloc_result], rax
    sub rsp, 40
    call __ds_gc_lock_leave
    add rsp, 40
    mov rax, [__ds_gc_alloc_result]
    ret
endp

proc __ds_gc_calloc
    local __ds_gc_calloc_count dq 0
    local __ds_gc_calloc_size dq 0
    local __ds_gc_calloc_bytes dq 0
    local __ds_gc_calloc_pointer dq 0
    local __ds_gc_calloc_result dq 0
    mov [__ds_gc_calloc_count], rcx
    mov [__ds_gc_calloc_size], rdx
    mov rax, rcx
    imul rax, rdx
    mov [__ds_gc_calloc_bytes], rax
    sub rsp, 40
    call __ds_gc_lock_enter
    add rsp, 40
    sub rsp, 40
    call __ds_gc_maybe_collect
    add rsp, 40
    mov rcx, [__ds_gc_calloc_count]
    mov rdx, [__ds_gc_calloc_size]
    sub rsp, 40
    call [calloc]
    add rsp, 40
    test rax, rax
    jz __ds_gc_calloc_done
    mov [__ds_gc_calloc_pointer], rax
    mov rcx, rax
    mov rdx, [__ds_gc_calloc_bytes]
    sub rsp, 40
    call __ds_gc_register
    add rsp, 40
    test rax, rax
    jnz __ds_gc_calloc_registered
    mov rcx, [__ds_gc_calloc_pointer]
    sub rsp, 40
    call [free]
    add rsp, 40
    mov qword [__ds_gc_calloc_pointer], 0
__ds_gc_calloc_registered:
    mov rax, [__ds_gc_calloc_pointer]
__ds_gc_calloc_done:
    mov [__ds_gc_calloc_result], rax
    sub rsp, 40
    call __ds_gc_lock_leave
    add rsp, 40
    mov rax, [__ds_gc_calloc_result]
    ret
endp

proc __ds_gc_realloc
    local __ds_gc_realloc_old dq 0
    local __ds_gc_realloc_size dq 0
    local __ds_gc_realloc_new dq 0
    local __ds_gc_realloc_record dq 0
    local __ds_gc_realloc_previous dq 0
    local __ds_gc_realloc_result dq 0
    mov [__ds_gc_realloc_old], rcx
    mov [__ds_gc_realloc_size], rdx
    sub rsp, 40
    call __ds_gc_lock_enter
    add rsp, 40
    sub rsp, 40
    call __ds_gc_maybe_collect
    add rsp, 40
    mov rcx, [__ds_gc_realloc_old]
    mov rdx, [__ds_gc_realloc_size]
    sub rsp, 40
    call [realloc]
    add rsp, 40
    mov [__ds_gc_realloc_new], rax
    test rax, rax
    jz __ds_gc_realloc_null_result
    mov rax, [__ds_gc_head]
    mov [__ds_gc_realloc_record], rax
__ds_gc_realloc_find:
    mov rdx, [__ds_gc_realloc_record]
    test rdx, rdx
    jz __ds_gc_realloc_register_new
    mov rax, [__ds_gc_realloc_old]
    cmp [rdx], rax
    je __ds_gc_realloc_update
    mov rax, [rdx+24]
    mov [__ds_gc_realloc_record], rax
    jmp __ds_gc_realloc_find
__ds_gc_realloc_update:
    mov rcx, [__ds_gc_total]
    mov rax, [rdx+8]
    sub rcx, rax
    mov [__ds_gc_total], rcx
    mov rax, [__ds_gc_realloc_new]
    mov rcx, [__ds_gc_realloc_record]
    sub rsp, 40
    call __ds_gc_unhash
    add rsp, 40
    mov rdx, [__ds_gc_realloc_record]
    mov rax, [__ds_gc_realloc_new]
    mov [rdx], rax
    mov rax, [__ds_gc_realloc_size]
    mov [rdx+8], rax
    add [__ds_gc_total], rax
    mov rcx, [__ds_gc_realloc_record]
    sub rsp, 40
    call __ds_gc_hash
    add rsp, 40
    jmp __ds_gc_realloc_done
__ds_gc_realloc_register_new:
    cmp qword [__ds_gc_realloc_old], 0
    jne __ds_gc_realloc_done
    mov rcx, [__ds_gc_realloc_new]
    mov rdx, [__ds_gc_realloc_size]
    sub rsp, 40
    call __ds_gc_register
    add rsp, 40
    jmp __ds_gc_realloc_done
__ds_gc_realloc_null_result:
    cmp qword [__ds_gc_realloc_size], 0
    jne __ds_gc_realloc_done
    mov rax, [__ds_gc_head]
    mov [__ds_gc_realloc_record], rax
    mov qword [__ds_gc_realloc_previous], 0
__ds_gc_realloc_remove_zero:
    mov rdx, [__ds_gc_realloc_record]
    test rdx, rdx
    jz __ds_gc_realloc_done
    mov rax, [__ds_gc_realloc_old]
    cmp [rdx], rax
    je __ds_gc_realloc_remove_found
    mov rax, [__ds_gc_realloc_record]
    mov [__ds_gc_realloc_previous], rax
    mov rax, [rdx+24]
    mov [__ds_gc_realloc_record], rax
    jmp __ds_gc_realloc_remove_zero
__ds_gc_realloc_remove_found:
    mov rcx, [__ds_gc_total]
    mov rax, [rdx+8]
    sub rcx, rax
    sub rcx, 40
    mov [__ds_gc_total], rcx
    cmp qword [__ds_gc_realloc_previous], 0
    jne __ds_gc_realloc_remove_after_previous
    mov rax, [rdx+24]
    mov [__ds_gc_head], rax
    jmp __ds_gc_realloc_remove_node
__ds_gc_realloc_remove_after_previous:
    mov rax, [rdx+24]
    mov rcx, [__ds_gc_realloc_previous]
    mov [rcx+24], rax
__ds_gc_realloc_remove_node:
    mov rcx, [__ds_gc_realloc_record]
    sub rsp, 40
    call __ds_gc_unhash
    add rsp, 40
    mov rcx, [__ds_gc_realloc_record]
    sub rsp, 40
    call [free]
    add rsp, 40
__ds_gc_realloc_done:
    mov rax, [__ds_gc_realloc_new]
    mov [__ds_gc_realloc_result], rax
    sub rsp, 40
    call __ds_gc_lock_leave
    add rsp, 40
    mov rax, [__ds_gc_realloc_result]
    ret
endp

proc __ds_gc_free
    local __ds_gc_free_pointer dq 0
    local __ds_gc_free_record dq 0
    local __ds_gc_free_previous dq 0
    local __ds_gc_free_size dq 0
    mov [__ds_gc_free_pointer], rcx
    sub rsp, 40
    call __ds_gc_lock_enter
    add rsp, 40
    mov rax, [__ds_gc_head]
    mov [__ds_gc_free_record], rax
    mov qword [__ds_gc_free_previous], 0
__ds_gc_free_find:
    mov rdx, [__ds_gc_free_record]
    test rdx, rdx
    jz __ds_gc_free_untracked
    mov rax, [__ds_gc_free_pointer]
    cmp [rdx], rax
    je __ds_gc_free_found
    mov rax, [__ds_gc_free_record]
    mov [__ds_gc_free_previous], rax
    mov rax, [rdx+24]
    mov [__ds_gc_free_record], rax
    jmp __ds_gc_free_find
__ds_gc_free_found:
    mov rax, [rdx+8]
    mov [__ds_gc_free_size], rax
    cmp qword [__ds_gc_free_previous], 0
    jne __ds_gc_free_unlink_previous
    mov rax, [rdx+24]
    mov [__ds_gc_head], rax
    jmp __ds_gc_free_release
__ds_gc_free_unlink_previous:
    mov rax, [rdx+24]
    mov rcx, [__ds_gc_free_previous]
    mov [rcx+24], rax
__ds_gc_free_release:
    mov rax, [__ds_gc_total]
    sub rax, [__ds_gc_free_size]
    sub rax, 40
    mov [__ds_gc_total], rax
    mov rcx, [__ds_gc_free_record]
    sub rsp, 40
    call __ds_gc_unhash
    add rsp, 40
    mov rcx, [__ds_gc_free_record]
    sub rsp, 40
    call [free]
    add rsp, 40
    mov rcx, [__ds_gc_free_pointer]
    sub rsp, 40
    call [free]
    add rsp, 40
    jmp __ds_gc_free_done
__ds_gc_free_untracked:
    mov rcx, [__ds_gc_free_pointer]
    sub rsp, 40
    call [free]
    add rsp, 40
__ds_gc_free_done:
    sub rsp, 40
    call __ds_gc_lock_leave
    add rsp, 40
    ret
endp
`
}

export default getGCRuntime
